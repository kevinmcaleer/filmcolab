"""
Review links for clients: create, revoke, expire, password, guest join (issue #237).
"""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import Cut, CutStatus, GuestReviewer, ReviewLink, Storyboard, StoryboardCollaborator, CollaborationRole
from app.services import email as email_service
from app.services import rate_limit
from tests.conftest import make_ready_cut


@pytest.fixture(autouse=True)
def fresh_rate_limits():
    rate_limit.reset()
    yield
    rate_limit.reset()


@pytest.fixture
def board(db, test_user):
    storyboard = Storyboard(user_id=test_user.id, title="Launch film")
    db.add(storyboard)
    db.commit()
    db.refresh(storyboard)
    return storyboard


@pytest.fixture
def cut(db, board):
    return make_ready_cut(db, board.id)


def make_link(client, headers, cut_id, **body):
    response = client.post(f"/api/cuts/{cut_id}/review-links", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def token_of(link):
    return link["url"].rsplit("/", 1)[1]


def guest():
    """A separate browser: its own cookies, no login."""
    return TestClient(app)


class TestEditors:
    def test_create_and_list(self, client, auth_headers, cut):
        link = make_link(client, auth_headers, cut.id, label="Acme", expires_in_days=7, password="open sesame")
        assert link["url"].startswith("http://localhost:8000/review/")
        assert len(token_of(link)) >= 40
        assert link["has_password"] is True
        assert link["label"] == "Acme"
        assert link["expires_at"]

        listed = client.get(f"/api/cuts/{cut.id}/review-links", headers=auth_headers).json()
        assert [l["id"] for l in listed["links"]] == [link["id"]]
        assert listed["email_enabled"] is False

    def test_only_ready_cuts_can_be_shared(self, client, auth_headers, db, cut):
        cut.status = CutStatus.PROCESSING
        db.commit()
        response = client.post(f"/api/cuts/{cut.id}/review-links", json={}, headers=auth_headers)
        assert response.status_code == 409

    def test_viewers_and_outsiders_cannot_make_links(self, client, db, premium_user, test_user, auth_headers, pro_auth_headers):
        storyboard = Storyboard(user_id=premium_user.id, title="Theirs")
        db.add(storyboard)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=storyboard.id, user_id=test_user.id, role=CollaborationRole.VIEWER))
        db.commit()
        cut = make_ready_cut(db, storyboard.id)
        assert client.post(f"/api/cuts/{cut.id}/review-links", json={}, headers=auth_headers).status_code == 403
        assert client.get(f"/api/cuts/{cut.id}/review-links", headers=pro_auth_headers).status_code == 403

    def test_revoke(self, client, auth_headers, cut):
        link = make_link(client, auth_headers, cut.id)
        revoked = client.post(f"/api/review-links/{link['id']}/revoke", headers=auth_headers).json()
        assert revoked["revoked_at"]
        again = client.post(f"/api/review-links/{link['id']}/revoke", headers=auth_headers).json()
        assert again["revoked_at"] == revoked["revoked_at"]
        assert client.post("/api/review-links/999/revoke", headers=auth_headers).status_code == 404

    def test_email_needs_mail_set_up(self, client, auth_headers, cut):
        link = make_link(client, auth_headers, cut.id)
        response = client.post(f"/api/review-links/{link['id']}/email", json={"email": "client@example.com"}, headers=auth_headers)
        assert response.status_code == 503

    def test_email_sends_the_link(self, client, auth_headers, cut, monkeypatch):
        sent = []

        async def fake_send(email, subject, html):
            sent.append((email, subject, html))
            return True

        monkeypatch.setattr(email_service, "is_email_configured", lambda: True)
        monkeypatch.setattr(email_service, "send_review_link_email", fake_send)
        link = make_link(client, auth_headers, cut.id, expires_in_days=30, password="pw")
        response = client.post(f"/api/review-links/{link['id']}/email",
                               json={"email": "client@example.com", "message": "Notes by Friday <b>please</b>"},
                               headers=auth_headers)
        assert response.status_code == 200
        email, subject, html = sent[0]
        assert email == "client@example.com"
        assert subject == "Test User sent you Rough cut to review"
        assert link["url"] in html
        assert "&lt;b&gt;please&lt;/b&gt;" in html
        assert "passcode" in html
        assert client.get(f"/api/cuts/{cut.id}/review-links", headers=auth_headers).json()["email_enabled"] is True

    def test_email_failure_and_revoked_link(self, client, auth_headers, cut, monkeypatch):
        async def failing(email, subject, html):
            return False

        monkeypatch.setattr(email_service, "is_email_configured", lambda: True)
        monkeypatch.setattr(email_service, "send_review_link_email", failing)
        link = make_link(client, auth_headers, cut.id)
        url = f"/api/review-links/{link['id']}/email"
        assert client.post(url, json={"email": "c@example.com"}, headers=auth_headers).status_code == 502
        client.post(f"/api/review-links/{link['id']}/revoke", headers=auth_headers)
        assert client.post(url, json={"email": "c@example.com"}, headers=auth_headers).status_code == 409

    def test_links_go_with_the_cut(self, client, auth_headers, db, cut, cut_storage):
        make_link(client, auth_headers, cut.id)
        assert client.delete(f"/api/cuts/{cut.id}", headers=auth_headers).status_code == 204
        assert db.query(ReviewLink).count() == 0


class TestGuests:
    def test_join_then_see_the_cut(self, client, auth_headers, cut):
        link = make_link(client, auth_headers, cut.id, label="Acme")
        browser = guest()
        before = browser.get(f"/api/review/{token_of(link)}").json()
        assert before == {"title": "Rough cut", "needs_password": False, "reviewer": None, "cut": None}

        joined = browser.post(f"/api/review/{token_of(link)}/join", json={"name": " Sam ", "email": "Sam@Example.com"})
        assert joined.status_code == 200
        assert joined.json()["reviewer"] == {"name": "Sam", "email": "sam@example.com"}
        assert joined.json()["cut"]["proxy_url"].startswith(f"/api/cuts/{cut.id}/media/proxy?token=")
        cookie = joined.headers["set-cookie"]
        assert "HttpOnly" in cookie and "samesite=lax" in cookie.lower()

        again = browser.get(f"/api/review/{token_of(link)}").json()
        assert again["reviewer"]["name"] == "Sam"
        listed = client.get(f"/api/cuts/{cut.id}/review-links", headers=auth_headers).json()
        assert listed["links"][0]["reviewers"][0]["email"] == "sam@example.com"

    def test_same_email_is_the_same_reviewer(self, client, auth_headers, db, cut):
        link = make_link(client, auth_headers, cut.id)
        guest().post(f"/api/review/{token_of(link)}/join", json={"name": "Sam", "email": "sam@example.com"})
        guest().post(f"/api/review/{token_of(link)}/join", json={"name": "Sam B", "email": "sam@example.com"})
        reviewers = db.query(GuestReviewer).all()
        assert [(r.name, r.email) for r in reviewers] == [("Sam B", "sam@example.com")]

    def test_password(self, client, auth_headers, cut):
        link = make_link(client, auth_headers, cut.id, password="open sesame")
        browser = guest()
        assert browser.get(f"/api/review/{token_of(link)}").json()["needs_password"] is True
        wrong = browser.post(f"/api/review/{token_of(link)}/join", json={"name": "Sam", "email": "s@example.com", "password": "nope"})
        assert wrong.status_code == 403
        missing = browser.post(f"/api/review/{token_of(link)}/join", json={"name": "Sam", "email": "s@example.com"})
        assert missing.status_code == 403
        right = browser.post(f"/api/review/{token_of(link)}/join", json={"name": "Sam", "email": "s@example.com", "password": "open sesame"})
        assert right.status_code == 200

    def test_revoked_link_says_so(self, client, auth_headers, cut):
        link = make_link(client, auth_headers, cut.id)
        browser = guest()
        browser.post(f"/api/review/{token_of(link)}/join", json={"name": "Sam", "email": "s@example.com"})
        client.post(f"/api/review-links/{link['id']}/revoke", headers=auth_headers)
        response = browser.get(f"/api/review/{token_of(link)}")
        assert response.status_code == 410
        assert "turned off" in response.json()["detail"]

    def test_expired_link_says_so(self, client, auth_headers, db, cut):
        link = make_link(client, auth_headers, cut.id, expires_in_days=1)
        row = db.get(ReviewLink, link["id"])
        row.expires_at = datetime(2026, 1, 5, tzinfo=timezone.utc)
        db.commit()
        response = guest().get(f"/api/review/{token_of(link)}")
        assert response.status_code == 410
        assert response.json()["detail"].startswith("This review link expired on 5 January 2026.")
        join = guest().post(f"/api/review/{token_of(link)}/join", json={"name": "Sam", "email": "s@example.com"})
        assert join.status_code == 410

    def test_unknown_link(self, db):
        response = guest().get("/api/review/not-a-real-token")
        assert response.status_code == 404
        assert "doesn't exist" in response.json()["detail"]

    def test_cookie_is_only_good_for_its_own_link(self, client, auth_headers, db, board, cut):
        first = make_link(client, auth_headers, cut.id)
        second = make_link(client, auth_headers, make_ready_cut(db, board.id, title="Other").id)
        browser = guest()
        browser.post(f"/api/review/{token_of(first)}/join", json={"name": "Sam", "email": "s@example.com"})
        assert browser.get(f"/api/review/{token_of(second)}").json()["cut"] is None

    def test_guest_cannot_reach_the_project(self, client, auth_headers, board, cut):
        link = make_link(client, auth_headers, cut.id)
        browser = guest()
        browser.post(f"/api/review/{token_of(link)}/join", json={"name": "Sam", "email": "s@example.com"})
        for path in (f"/api/storyboards/{board.id}", f"/api/storyboards/{board.id}/cards",
                     f"/api/cuts/{cut.id}", f"/api/storyboards/{board.id}/cuts"):
            assert browser.get(path).status_code in (401, 403), path

    def test_join_needs_a_name_and_real_email(self, client, auth_headers, cut):
        link = make_link(client, auth_headers, cut.id)
        browser = guest()
        assert browser.post(f"/api/review/{token_of(link)}/join", json={"name": "", "email": "s@example.com"}).status_code == 422
        assert browser.post(f"/api/review/{token_of(link)}/join", json={"name": "Sam", "email": "nope"}).status_code == 422

    def test_join_is_rate_limited(self, client, auth_headers, cut):
        link = make_link(client, auth_headers, cut.id, password="pw")
        browser = guest()
        codes = [browser.post(f"/api/review/{token_of(link)}/join",
                              json={"name": "Sam", "email": "s@example.com", "password": "x"}).status_code
                 for _ in range(11)]
        assert codes[:10] == [403] * 10
        assert codes[10] == 429

    def test_guest_reviewer_dependency(self, client, auth_headers, cut):
        import asyncio
        from fastapi import HTTPException
        from starlette.requests import Request
        from app.api.review_links import get_guest_reviewer
        from tests.conftest import TestingSessionLocal

        link = make_link(client, auth_headers, cut.id)
        db = TestingSessionLocal()
        request = Request({"type": "http", "headers": [], "client": ("1.2.3.4", 1)})
        with pytest.raises(HTTPException) as refused:
            asyncio.run(get_guest_reviewer(token_of(link), request, db))
        assert refused.value.status_code == 401
        db.close()


class TestRateLimit:
    def test_window(self):
        clock = iter([0, 1, 2, 61.5]).__next__
        assert rate_limit.check_rate("k", 2, 60, clock)
        assert rate_limit.check_rate("k", 2, 60, clock)
        assert not rate_limit.check_rate("k", 2, 60, clock)
        assert rate_limit.check_rate("k", 2, 60, clock)


class TestPage:
    def test_review_page_renders_for_anyone(self):
        response = guest().get("/review/abc123")
        assert response.status_code == 200
        assert 'data-review-token="abc123"' in response.text

    def test_cuts_page_renders(self, client):
        response = client.get("/storyboards/4/cuts")
        assert response.status_code == 200
        assert 'data-storyboard-id="4"' in response.text

    def test_cut_review_page_renders(self, client):
        response = client.get("/cuts/12")
        assert response.status_code == 200
        assert 'data-cut-id="12"' in response.text
        assert "review_player.js" in response.text
