"""
Tests for personal API tokens (Issue #80).
"""
from fastapi import status

from app.models import ApiToken
from app.services.api_tokens import MAX_TOKENS_PER_USER, hash_token


def create_token(client, auth_headers, name="Claude MCP"):
    response = client.post("/api/auth/tokens", headers=auth_headers, json={"name": name})
    assert response.status_code == status.HTTP_201_CREATED
    return response.json()


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


class TestTokenManagement:
    def test_create_returns_token_once_and_stores_hash(self, client, auth_headers, db):
        created = create_token(client, auth_headers, "  Agent  ")
        assert created["name"] == "Agent"
        assert created["token"].startswith("fc_") and len(created["token"]) > 40
        assert created["prefix"] == created["token"][:10]

        row = db.query(ApiToken).one()
        assert row.token_hash == hash_token(created["token"])
        assert created["token"] not in (row.token_hash, row.prefix)

        listed = client.get("/api/auth/tokens", headers=auth_headers).json()["tokens"]
        assert [t["name"] for t in listed] == ["Agent"]
        assert "token" not in listed[0]

    def test_name_is_required(self, client, auth_headers):
        response = client.post("/api/auth/tokens", headers=auth_headers, json={"name": ""})
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    def test_needs_login(self, client, db):
        assert client.get("/api/auth/tokens").status_code == status.HTTP_401_UNAUTHORIZED

    def test_token_cannot_manage_tokens(self, client, auth_headers):
        token = create_token(client, auth_headers)["token"]
        for method, path in [("GET", "/api/auth/tokens"), ("POST", "/api/auth/tokens"), ("DELETE", "/api/auth/tokens/1")]:
            response = client.request(method, path, headers=bearer(token), json={"name": "more"})
            assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_limit_on_active_tokens(self, client, auth_headers):
        for i in range(MAX_TOKENS_PER_USER):
            create_token(client, auth_headers, f"t{i}")
        response = client.post("/api/auth/tokens", headers=auth_headers, json={"name": "one more"})
        assert response.status_code == status.HTTP_400_BAD_REQUEST
        # Revoking one frees a place
        client.delete("/api/auth/tokens/1", headers=auth_headers)
        create_token(client, auth_headers, "after revoke")


class TestTokenAuth:
    def test_token_authenticates_api_calls_and_records_use(self, client, auth_headers, db):
        created = create_token(client, auth_headers)
        me = client.get("/api/auth/me", headers=bearer(created["token"]))
        assert me.status_code == status.HTTP_200_OK
        assert me.json()["username"] == "testuser"
        db.expire_all()
        assert db.query(ApiToken).one().last_used_at is not None

    def test_revoked_token_is_refused(self, client, auth_headers):
        created = create_token(client, auth_headers)
        revoked = client.delete(f"/api/auth/tokens/{created['id']}", headers=auth_headers)
        assert revoked.status_code == status.HTTP_200_OK
        assert revoked.json()["revoked_at"] is not None
        response = client.get("/api/auth/me", headers=bearer(created["token"]))
        assert response.status_code == status.HTTP_401_UNAUTHORIZED
        # Revoking twice is harmless
        assert client.delete(f"/api/auth/tokens/{created['id']}", headers=auth_headers).status_code == 200

    def test_unknown_token_is_refused(self, client, db):
        response = client.get("/api/auth/me", headers=bearer("fc_not-a-real-token"))
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    def test_cannot_revoke_someone_elses_token(self, client, auth_headers, premium_auth_headers):
        created = create_token(client, auth_headers)
        response = client.delete(f"/api/auth/tokens/{created['id']}", headers=premium_auth_headers)
        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_inactive_user_token_is_refused(self, client, auth_headers, test_user, db):
        created = create_token(client, auth_headers)
        test_user.is_active = False
        db.commit()
        response = client.get("/api/auth/me", headers=bearer(created["token"]))
        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_token_reads_teleprompter_hierarchy(self, client, auth_headers):
        token = create_token(client, auth_headers)["token"]
        sb = client.post("/api/storyboards", headers=auth_headers, json={"title": "T"}).json()
        response = client.get(f"/api/storyboards/{sb['id']}/cards/hierarchy", headers=bearer(token))
        assert response.status_code == status.HTTP_200_OK
