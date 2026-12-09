"""
Tests for inviting people without an account (Issue #136).
"""
import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import status

from app.models import Storyboard, StoryboardCollaborator, StoryboardInvitation, CollaborationRole
from app.services.email import render_invitation_email, send_invitation_email


@pytest.fixture
def board(db, test_user):
    sb = Storyboard(user_id=test_user.id, title="Shared film")
    db.add(sb)
    db.commit()
    db.refresh(sb)
    return sb


def invite(client, headers, sb, email="new@example.com", role="editor"):
    return client.post(f"/api/storyboards/{sb.id}/invitations", headers=headers, json={"email": email, "role": role})


def token_of(response):
    return response.json()["invite_url"].rsplit("/", 1)[1]


class TestCreate:

    def test_owner_gets_a_link(self, client, auth_headers, board):
        response = invite(client, auth_headers, board, email="New@Example.com")
        assert response.status_code == status.HTTP_201_CREATED
        data = response.json()
        assert (data["email"], data["role"], data["expired"]) == ("new@example.com", "editor", False)
        assert data["invite_url"].startswith("http://testserver/invite/")
        assert data["email_sent"] is False

    def test_registered_email_is_409(self, client, auth_headers, board, premium_user):
        response = invite(client, auth_headers, board, email=premium_user.email.upper())
        assert response.status_code == status.HTTP_409_CONFLICT

    def test_owner_role_is_refused(self, client, auth_headers, board):
        assert invite(client, auth_headers, board, role="owner").status_code == 422

    def test_collaborators_cannot_invite(self, client, premium_auth_headers, db, board, premium_user):
        db.add(StoryboardCollaborator(storyboard_id=board.id, user_id=premium_user.id, role=CollaborationRole.EDITOR))
        db.commit()
        assert invite(client, premium_auth_headers, board).status_code == 403

    def test_reinvite_replaces_the_link(self, client, auth_headers, db, board):
        old = token_of(invite(client, auth_headers, board, role="viewer"))
        renewed = invite(client, auth_headers, board, role="editor")
        assert token_of(renewed) != old
        assert renewed.json()["role"] == "editor"
        assert db.query(StoryboardInvitation).count() == 1
        assert client.get(f"/api/invitations/{old}").status_code == 404

    def test_email_is_queued_when_configured(self, client, auth_headers, board):
        with patch("app.api.invitations.is_email_configured", return_value=True), \
             patch("app.api.invitations.send_invitation_email", new_callable=AsyncMock) as send:
            response = invite(client, auth_headers, board)
        assert response.json()["email_sent"] is True
        email, title, inviter, role, url = send.call_args.args
        assert (email, title, inviter, role) == ("new@example.com", "Shared film", "testuser", "editor")
        assert url == response.json()["invite_url"]


class TestListAndRevoke:

    def test_owner_lists_pending_invitations(self, client, auth_headers, board):
        invite(client, auth_headers, board, email="a@example.com")
        invite(client, auth_headers, board, email="b@example.com")
        data = client.get(f"/api/storyboards/{board.id}/invitations", headers=auth_headers).json()
        assert [i["email"] for i in data] == ["a@example.com", "b@example.com"]

    def test_accepted_invitations_are_not_listed(self, client, auth_headers, premium_auth_headers, board):
        invite(client, auth_headers, board, email="a@example.com")
        token = token_of(invite(client, auth_headers, board, email="b@example.com"))
        client.post(f"/api/invitations/{token}/accept", headers=premium_auth_headers)
        data = client.get(f"/api/storyboards/{board.id}/invitations", headers=auth_headers).json()
        assert [i["email"] for i in data] == ["a@example.com"]

    def test_revoke_stops_the_link(self, client, auth_headers, board):
        created = invite(client, auth_headers, board)
        response = client.delete(f"/api/storyboards/{board.id}/invitations/{created.json()['id']}", headers=auth_headers)
        assert response.status_code == 204
        assert client.get(f"/api/invitations/{token_of(created)}").status_code == 404

    def test_revoke_unknown_is_404(self, client, auth_headers, board):
        assert client.delete(f"/api/storyboards/{board.id}/invitations/999", headers=auth_headers).status_code == 404

    def test_non_owner_cannot_list(self, client, pro_auth_headers, board):
        assert client.get(f"/api/storyboards/{board.id}/invitations", headers=pro_auth_headers).status_code == 403


class TestPreview:

    def test_anyone_with_the_link_sees_what_it_is_for(self, client, auth_headers, board):
        token = token_of(invite(client, auth_headers, board))
        response = client.get(f"/api/invitations/{token}")
        assert response.status_code == 200
        assert response.json() == {
            "storyboard_title": "Shared film", "invited_by_username": "testuser",
            "role": "editor", "status": "pending",
        }

    def test_unknown_token_is_404(self, client):
        assert client.get("/api/invitations/nope").status_code == 404

    def test_expired_status(self, client, auth_headers, db, board):
        token = token_of(invite(client, auth_headers, board))
        db.query(StoryboardInvitation).update({"expires_at": datetime.now(timezone.utc) - timedelta(minutes=1)})
        db.commit()
        assert client.get(f"/api/invitations/{token}").json()["status"] == "expired"


class TestAccept:

    def test_accepting_makes_a_collaborator(self, client, auth_headers, premium_auth_headers, db, board, premium_user):
        token = token_of(invite(client, auth_headers, board, role="editor"))
        response = client.post(f"/api/invitations/{token}/accept", headers=premium_auth_headers)
        assert response.status_code == 200
        assert response.json() == {"storyboard_id": board.id}
        assert client.get(f"/api/storyboards/{board.id}", headers=premium_auth_headers).json()["role"] == "editor"
        assert client.get(f"/api/invitations/{token}").json()["status"] == "accepted"
        rows = db.query(StoryboardCollaborator).filter_by(storyboard_id=board.id).all()
        assert [(r.user_id, r.invited_by) for r in rows] == [(premium_user.id, board.user_id)]

    def test_link_works_once(self, client, auth_headers, premium_auth_headers, pro_auth_headers, board):
        token = token_of(invite(client, auth_headers, board))
        client.post(f"/api/invitations/{token}/accept", headers=premium_auth_headers)
        response = client.post(f"/api/invitations/{token}/accept", headers=pro_auth_headers)
        assert response.status_code == status.HTTP_410_GONE
        assert "already been used" in response.json()["detail"]

    def test_expired_link_is_gone(self, client, auth_headers, premium_auth_headers, db, board):
        token = token_of(invite(client, auth_headers, board))
        db.query(StoryboardInvitation).update({"expires_at": datetime.now(timezone.utc) - timedelta(minutes=1)})
        db.commit()
        response = client.post(f"/api/invitations/{token}/accept", headers=premium_auth_headers)
        assert response.status_code == status.HTTP_410_GONE
        assert "expired" in response.json()["detail"]

    def test_someone_with_access_just_uses_it_up(self, client, auth_headers, db, board):
        token = token_of(invite(client, auth_headers, board))
        response = client.post(f"/api/invitations/{token}/accept", headers=auth_headers)
        assert response.json() == {"storyboard_id": board.id}
        assert db.query(StoryboardCollaborator).count() == 0

    def test_needs_login(self, client, auth_headers, board):
        token = token_of(invite(client, auth_headers, board))
        assert client.post(f"/api/invitations/{token}/accept").status_code in (401, 403)


def test_deleting_the_storyboard_deletes_its_invitations(client, auth_headers, db, board):
    invite(client, auth_headers, board)
    assert client.delete(f"/api/storyboards/{board.id}", headers=auth_headers).status_code == 204
    assert db.query(StoryboardInvitation).count() == 0


class TestInvitationEmail:

    def test_escapes_user_text(self):
        html = render_invitation_email("<b>Film</b>", "kev", "viewer", "https://x/invite/t")
        assert "&lt;b&gt;Film&lt;/b&gt;" in html
        assert "a viewer" in html and "https://x/invite/t" in html

    def test_not_sent_without_email_config(self):
        with patch("app.services.email.is_email_configured", return_value=False):
            assert asyncio.run(send_invitation_email("a@x.com", "T", "kev", "editor", "u")) is False

    def test_sent_when_configured(self):
        with patch("app.services.email.is_email_configured", return_value=True), \
             patch("app.services.email.FastMail") as fast_mail:
            fast_mail.return_value.send_message = AsyncMock()
            assert asyncio.run(send_invitation_email("a@x.com", "T", "kev", "editor", "u")) is True
            message = fast_mail.return_value.send_message.call_args.args[0]
            assert message.recipients[0].email == "a@x.com"

    def test_send_failure_returns_false(self):
        with patch("app.services.email.is_email_configured", return_value=True), \
             patch("app.services.email.FastMail") as fast_mail:
            fast_mail.return_value.send_message = AsyncMock(side_effect=RuntimeError("smtp down"))
            assert asyncio.run(send_invitation_email("a@x.com", "T", "kev", "editor", "u")) is False
