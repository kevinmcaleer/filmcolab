"""Publish pack (issue #458): pack order, required mentions and the Jekyll draft."""
from datetime import date

import pytest

from app.models import ProjectDocument, PublishedVideo, Storyboard
from app.services import publish_pack as pp


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Grover", user_id=test_user.id, tags=["Robots", "MicroPython"])
    db.add(storyboard)
    db.commit()
    return storyboard


def write(client, headers, sid, kind, markdown, **extra):
    return client.put(f"/api/storyboards/{sid}/documents/kind/{kind}", json={"markdown": markdown, **extra},
                      headers=headers)


def pack(client, headers, sid):
    return client.get(f"/api/storyboards/{sid}/publish-pack", headers=headers).json()


class TestMentioned:
    @pytest.mark.parametrize("text,mention,found", [
        ("Get the XIAO RP2350 here", "xiao  rp2350", True),
        ("Buy: https://www.seeedstudio.com/xiao/ today", "seeedstudio.com/xiao", True),
        ("Buy: seeedstudio.com/xiao", "https://www.seeedstudio.com/xiao/", True),
        ("Nothing here", "XIAO", False),
        ("anything", "   ", False),
    ])
    def test_mentions(self, text, mention, found):
        assert pp.mentioned(text, mention) is found


class TestPack:
    def test_order_and_states(self, client, auth_headers, project):
        write(client, auth_headers, project.id, "description", "Grover maps a room.", status="done")
        write(client, auth_headers, project.id, "blog_post", "# Grover\n\nPost.")
        body = pack(client, auth_headers, project.id)
        assert [(i["kind"], i["status"]) for i in body["items"]] == [
            ("blog_post", "draft"), ("description", "done"), ("social_posts", "missing"), ("newsletter", "missing")]
        assert body["requirements"] == [] and body["missing"] == 0 and body["can_edit"] is True

    def test_required_mentions_met_missing_and_not_written(self, client, auth_headers, project):
        sid = project.id
        write(client, auth_headers, sid, "description", "Get the XIAO RP2350: https://seeed.cc/xiao")
        write(client, auth_headers, sid, "blog_post", "A post without the name.")
        added = client.post(f"/api/storyboards/{sid}/publish-requirements", headers=auth_headers,
                            json={"mention": " XIAO RP2350 ", "note": "In the first two lines"})
        assert added.status_code == 201
        requirement = added.json()["requirements"][0]
        assert requirement["checks"] == {"description": "met", "blog_post": "missing", "social_posts": "not_written"}
        assert (requirement["mention"], requirement["met"], requirement["added_by"]) == ("XIAO RP2350", False, "testuser")
        assert added.json()["missing"] == 1
        steps = client.get(f"/api/storyboards/{sid}/steps", headers=auth_headers).json()
        assert steps["requirements_missing"] == 1
        link = client.post(f"/api/storyboards/{sid}/publish-requirements", headers=auth_headers,
                           json={"mention": "https://seeed.cc/xiao/", "places": ["description"]}).json()
        assert link["requirements"][1]["met"] is True
        write(client, auth_headers, sid, "blog_post", "Now with the XIAO RP2350.")
        write(client, auth_headers, sid, "social_posts", "xiao rp2350!")
        assert pack(client, auth_headers, sid)["missing"] == 0
        gone = client.delete(f"/api/storyboards/{sid}/publish-requirements/{requirement['id']}", headers=auth_headers)
        assert len(gone.json()["requirements"]) == 1
        assert client.delete(f"/api/storyboards/{sid}/publish-requirements/999", headers=auth_headers).status_code == 404

    def test_agents_are_told_the_mentions(self, client, auth_headers, project):
        client.post(f"/api/storyboards/{project.id}/publish-requirements", headers=auth_headers,
                    json={"mention": "XIAO", "places": ["description"]})
        context = client.get(f"/api/storyboards/{project.id}/direction/context", headers=auth_headers).json()
        assert context["required_mentions"] == [{"mention": "XIAO", "places": ["description"], "note": None}]

    def test_places_must_be_known(self, client, auth_headers, project):
        assert client.post(f"/api/storyboards/{project.id}/publish-requirements", headers=auth_headers,
                           json={"mention": "x", "places": ["script"]}).status_code == 422


class TestJekyll:
    def test_front_matter_is_added(self, db, project):
        project.target_publish_date = date(2026, 12, 20)
        db.add(PublishedVideo(storyboard_id=project.id, platform="youtube", video_id="abc123", is_main=True))
        doc = ProjectDocument(storyboard_id=project.id, kind="blog_post", title="Blog post", position=0,
                              markdown="# Grover: a rover\n\nIt maps the room.\n")
        db.add(doc)
        db.commit()
        name, text = pp.jekyll_post(db, project, doc, None)
        assert name == "2026-12-20-grover-a-rover.md"
        assert text == ('---\ntitle: "Grover: a rover"\ndate: 2026-12-20\ntags: [Robots, MicroPython]\n'
                        "cover: \"https://img.youtube.com/vi/abc123/maxresdefault.jpg\"\nyoutube: abc123\n"
                        "published: false\n---\n\n# Grover: a rover\n\nIt maps the room.\n")

    def test_its_own_front_matter_wins(self, db, project):
        doc = ProjectDocument(storyboard_id=project.id, kind="blog_post", title="Blog post", position=0,
                              markdown="---\nlayout: post\ntitle: Mine\ndate: 2025-01-02\n---\nBody\n")
        db.add(doc)
        db.commit()
        name, text = pp.jekyll_post(db, project, doc, "Locked", today=date(2026, 1, 1))
        assert name == "2025-01-02-mine.md"
        assert text.startswith("---\nlayout: post\ntitle: Mine\ndate: 2025-01-02\ntags: [Robots, MicroPython]\n"
                               "published: false\n---\n\nBody")

    def test_download(self, client, auth_headers, project):
        sid = project.id
        assert client.get(f"/api/storyboards/{sid}/blog-post.md", headers=auth_headers).status_code == 404
        client.put(f"/api/storyboards/{sid}/direction", headers=auth_headers,
                   json={"working_title": "Grover maps", "lock": ["working_title"]})
        write(client, auth_headers, sid, "blog_post", "Body")
        response = client.get(f"/api/storyboards/{sid}/blog-post.md", headers=auth_headers)
        assert response.status_code == 200
        assert '-grover-maps.md"' in response.headers["content-disposition"]
        assert "title: Grover maps\n" in response.text and "published: false" in response.text


class TestFinalCutChapters:
    """The final cut's YouTube chapters (#439) in the pack, and whether the description has them."""

    def test_none_without_a_final_cut(self, client, auth_headers, project):
        assert pack(client, auth_headers, project.id)["chapters"] is None

    def test_chapters_and_the_description_check(self, client, auth_headers, project, db):
        from app.models import Card, CardType, CutSceneMarker
        from app.services.final_cut import set_final
        from tests.conftest import make_ready_cut
        scenes = [Card(storyboard_id=project.id, card_type=CardType.SCENE, title=t, position=i)
                  for i, t in enumerate(["Hook", "Parts", "Build"])]
        db.add_all(scenes)
        db.commit()
        cut = make_ready_cut(db, project.id, title="Final", frames=25 * 90)
        for scene, seconds in zip(scenes, (0, 20, 50)):
            db.add(CutSceneMarker(cut_id=cut.id, card_id=scene.id, start_frame=25 * seconds))
        db.commit()
        set_final(db, cut, True)

        chapters = pack(client, auth_headers, project.id)["chapters"]
        assert chapters == {"cut_id": cut.id, "cut_title": "Final", "text": "0:00 Hook\n0:20 Parts\n0:50 Build",
                            "problems": [], "in_description": False}
        write(client, auth_headers, project.id, "description", "A robot.\n\n0:00 Hook\n0:20  Parts\n0:50 Build\n")
        assert pack(client, auth_headers, project.id)["chapters"]["in_description"] is True
