"""Project documents (issue #454): kinds, versions, summaries and the API."""
from datetime import datetime, timedelta, timezone

import pytest

from app.models import CollaborationRole, ProjectDocument, ProjectDocumentVersion, Storyboard, StoryboardCollaborator, User
from app.services import document_kinds as kinds
from app.services import project_documents as docs
from app.services.auth import get_password_hash


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Grover", user_id=test_user.id)
    db.add(storyboard)
    db.commit()
    return storyboard


def url(storyboard_id, rest=""):
    return f"/api/storyboards/{storyboard_id}/documents{rest}"


class TestKinds:
    def test_every_kind_has_a_label_group_and_vault_number(self):
        for kind in kinds.kind_list():
            assert kind["label"] and kind["group"] in kinds.GROUP_LABELS and kind["number"] >= 0

    def test_vault_numbers_are_unique(self):
        numbers = [kind["number"] for kind in kinds.kind_list()]
        assert len(numbers) == len(set(numbers))

    def test_an_unknown_kind_reads_as_a_note(self):
        assert not kinds.is_kind("poem")
        assert kinds.label("poem") == "Note"


class TestSummary:
    def test_skips_front_matter_embeds_and_headings(self):
        markdown = "---\ntags:\n  - brief\n---\n![[Nav - Grover]]\n\n---\n\n# Brief\n\n> Grover maps a **room**.\n"
        assert docs.summary_of(markdown) == "Grover maps a room."

    def test_keeps_link_words(self):
        assert docs.summary_of("See [the wiki](https://example.com) and [[Snakie]].") == "See the wiki and Snakie."

    def test_long_text_is_cut(self):
        summary = docs.summary_of("word " * 100)
        assert len(summary) <= docs.SUMMARY_LENGTH and summary.endswith("…")

    def test_empty(self):
        assert docs.summary_of("") == "" and docs.summary_of("# Only a heading") == ""


class TestSaveDocument:
    def make(self, db, project, markdown="first", writer="kev"):
        return docs.create_document(db, project, "brief", None, markdown, writer, docs.PERSON, None)

    def versions(self, db, document):
        return db.query(ProjectDocumentVersion).filter_by(document_id=document.id).all()

    def test_a_kind_is_its_own_title(self, db, project):
        assert self.make(db, project).title == "Brief"

    def test_the_same_writer_in_one_sitting_keeps_one_version(self, db, project):
        document = self.make(db, project)
        now = datetime.now(timezone.utc) + timedelta(minutes=10)
        docs.save_document(db, document, "second", "kev", docs.PERSON, None, now=now)
        docs.save_document(db, document, "third", "kev", docs.PERSON, None, now=now + timedelta(seconds=30))
        assert [v.markdown for v in self.versions(db, document)] == ["first"]
        assert document.markdown == "third"

    def test_another_writer_always_keeps_a_version(self, db, project):
        document = self.make(db, project)
        docs.save_document(db, document, "agent text", "Claude pipeline", docs.ASSISTANT, None)
        docs.save_document(db, document, "kev again", "kev", docs.PERSON, None)
        assert [v.written_by for v in self.versions(db, document)] == ["kev", "Claude pipeline"]
        assert document.updated_source == docs.PERSON

    def test_an_unchanged_save_keeps_nothing(self, db, project):
        document = self.make(db, project)
        docs.save_document(db, document, "first", "someone else", docs.PERSON, None)
        assert self.versions(db, document) == []
        assert document.updated_by == "kev"

    def test_an_empty_document_keeps_no_version(self, db, project):
        document = self.make(db, project, markdown="")
        docs.save_document(db, document, "text", "bot", docs.ASSISTANT, None)
        assert self.versions(db, document) == []

    def test_only_the_newest_are_kept(self, db, project, monkeypatch):
        monkeypatch.setattr(docs, "VERSION_LIMIT", 2)
        document = self.make(db, project)
        for n in range(4):
            docs.save_document(db, document, f"text {n}", f"writer {n}", docs.PERSON, None)
        assert len(self.versions(db, document)) == 2

    def test_order_follows_the_pipeline_then_notes(self, db, project):
        docs.create_document(db, project, "note", "Ideas", "", "kev", docs.PERSON, None)
        docs.create_document(db, project, "newsletter", None, "", "kev", docs.PERSON, None)
        docs.create_document(db, project, "brief", None, "", "kev", docs.PERSON, None)
        assert [d.kind for d in docs.project_documents(db, project.id)] == ["brief", "newsletter", "note"]


class TestDocumentsApi:
    def test_list_is_empty_with_the_kinds(self, client, auth_headers, project):
        body = client.get(url(project.id), headers=auth_headers).json()
        assert body["documents"] == [] and body["can_edit"] is True
        assert body["kinds"][0]["key"] == "brief" and body["groups"]["develop"] == "Develop"

    def test_create_read_update_and_delete(self, client, auth_headers, project):
        made = client.post(url(project.id), json={"kind": "research", "markdown": "# R\n\nChips."}, headers=auth_headers)
        assert made.status_code == 201
        doc = made.json()
        assert doc["title"] == "Research" and doc["summary"] == "Chips." and doc["updated_by"] == "testuser"
        changed = client.put(url(project.id, f"/{doc['id']}"), json={"title": "Sources", "status": "done",
                                                                     "markdown": "More."}, headers=auth_headers).json()
        assert (changed["title"], changed["status"], changed["markdown"]) == ("Sources", "done", "More.")
        assert client.get(url(project.id, f"/{doc['id']}"), headers=auth_headers).json()["markdown"] == "More."
        assert client.delete(url(project.id, f"/{doc['id']}"), headers=auth_headers).status_code == 204
        assert client.get(url(project.id, f"/{doc['id']}"), headers=auth_headers).status_code == 404

    def test_one_of_each_kind_but_many_notes(self, client, auth_headers, project):
        assert client.post(url(project.id), json={"kind": "brief"}, headers=auth_headers).status_code == 201
        second = client.post(url(project.id), json={"kind": "brief"}, headers=auth_headers)
        assert second.status_code == 409 and "already has a brief" in second.json()["detail"]
        for _ in range(2):
            assert client.post(url(project.id), json={"kind": "note", "title": "Idea"}, headers=auth_headers).status_code == 201

    def test_an_unknown_kind_is_refused(self, client, auth_headers, project):
        response = client.post(url(project.id), json={"kind": "poem"}, headers=auth_headers)
        assert response.status_code == 422 and "Unknown kind" in response.json()["detail"]

    def test_write_by_kind_makes_then_keeps_a_version(self, client, auth_headers, project, db):
        first = client.put(url(project.id, "/kind/hook"), json={"markdown": "Option A"}, headers=auth_headers).json()
        db.query(ProjectDocument).filter_by(id=first["id"]).update({"updated_by": "Claude pipeline"})
        db.commit()
        second = client.put(url(project.id, "/kind/hook"), json={"markdown": "Option B", "status": "done"},
                            headers=auth_headers).json()
        assert second["id"] == first["id"] and second["versions"] == 1 and second["status"] == "done"
        read = client.get(url(project.id, "/kind/hook"), headers=auth_headers).json()
        assert read["markdown"] == "Option B"

    def test_reading_a_kind_the_project_lacks(self, client, auth_headers, project):
        response = client.get(url(project.id, "/kind/newsletter"), headers=auth_headers)
        assert response.status_code == 404 and "no newsletter yet" in response.json()["detail"]

    def test_history_and_restore(self, client, auth_headers, project, db):
        doc = client.post(url(project.id), json={"kind": "outline", "markdown": "v1"}, headers=auth_headers).json()
        db.query(ProjectDocument).filter_by(id=doc["id"]).update({"updated_by": "someone"})
        db.commit()
        client.put(url(project.id, f"/{doc['id']}"), json={"markdown": "v2"}, headers=auth_headers)
        versions = client.get(url(project.id, f"/{doc['id']}/versions"), headers=auth_headers).json()
        assert len(versions) == 1 and versions[0]["author"] == "someone"
        version = client.get(url(project.id, f"/{doc['id']}/versions/{versions[0]['id']}"), headers=auth_headers).json()
        assert version["markdown"] == "v1"
        restored = client.post(url(project.id, f"/{doc['id']}/versions/{versions[0]['id']}/restore"),
                               headers=auth_headers).json()
        assert restored["markdown"] == "v1" and restored["versions"] == 2
        assert client.get(url(project.id, f"/{doc['id']}/versions/999"), headers=auth_headers).status_code == 404

    def test_an_api_token_writes_as_your_assistant(self, client, auth_headers, project):
        token = client.post("/api/auth/tokens", json={"name": "Claude pipeline"}, headers=auth_headers).json()["token"]
        body = client.put(url(project.id, "/kind/brief"), json={"markdown": "Hi"},
                          headers={"Authorization": f"Bearer {token}"}).json()
        assert (body["updated_by"], body["updated_source"]) == ("Claude pipeline", "assistant")

    def test_another_projects_document_is_not_found(self, client, auth_headers, project, db, test_user):
        other = Storyboard(title="Other", user_id=test_user.id)
        db.add(other)
        db.commit()
        doc = client.post(url(project.id), json={"kind": "brief"}, headers=auth_headers).json()
        assert client.get(url(other.id, f"/{doc['id']}"), headers=auth_headers).status_code == 404


class TestRoles:
    @pytest.fixture
    def viewer_headers(self, client, db, project):
        viewer = User(email="v@example.com", username="viewer", hashed_password=get_password_hash("password123"),
                      is_active=True, is_verified=True)
        db.add(viewer)
        db.commit()
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=viewer.id, role=CollaborationRole.VIEWER))
        db.commit()
        token = client.post("/api/auth/login", json={"username": "viewer", "password": "password123"}).json()
        return {"Authorization": f"Bearer {token['access_token']}"}

    def test_viewers_read_but_do_not_write(self, client, auth_headers, viewer_headers, project):
        doc = client.post(url(project.id), json={"kind": "brief", "markdown": "Hi"}, headers=auth_headers).json()
        listing = client.get(url(project.id), headers=viewer_headers).json()
        assert listing["can_edit"] is False and len(listing["documents"]) == 1
        assert client.put(url(project.id, f"/{doc['id']}"), json={"markdown": "x"}, headers=viewer_headers).status_code == 403
        assert client.post(url(project.id), json={"kind": "hook"}, headers=viewer_headers).status_code == 403
        assert client.put(url(project.id, "/kind/hook"), json={"markdown": "x"}, headers=viewer_headers).status_code == 403

    def test_strangers_cannot_read(self, client, db, project):
        stranger = User(email="s@example.com", username="stranger", hashed_password=get_password_hash("password123"),
                        is_active=True, is_verified=True)
        db.add(stranger)
        db.commit()
        token = client.post("/api/auth/login", json={"username": "stranger", "password": "password123"}).json()
        assert client.get(url(project.id), headers={"Authorization": f"Bearer {token['access_token']}"}).status_code == 403

    def test_deleting_the_project_deletes_its_documents(self, client, auth_headers, project, db):
        client.post(url(project.id), json={"kind": "brief", "markdown": "a"}, headers=auth_headers)
        client.delete(f"/api/storyboards/{project.id}", headers=auth_headers)
        assert db.query(ProjectDocument).count() == 0
