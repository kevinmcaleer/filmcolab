"""Script templates (issue #321): FilmColab's own, and a person's own saved from a project."""
import pytest

from app.services.script_parser import parse_editor_scenes
from app.services.script_templates import BUILT_IN, built_in_markdown, without_title


@pytest.mark.parametrize("key", [t["key"] for t in BUILT_IN])
def test_every_template_parses_into_scenes_and_shots(key):
    scenes = parse_editor_scenes(f"// Title: Test\n\n{built_in_markdown(key)}")
    assert len(scenes) >= 1
    assert all(scene.shots for scene in scenes), "every section has a shot"
    assert sum(len(scene.shots) for scene in scenes) >= 2


def test_templates_have_no_front_matter_but_the_title():
    # A `// Key: value` comment at the top would be read as front matter
    for template in BUILT_IN:
        first = built_in_markdown(template["key"]).splitlines()[0]
        assert ":" not in first, template["key"]


def test_without_title_drops_only_the_first_title_line():
    assert without_title("// Title: Arm\n\n### Hook\n") == "### Hook\n"
    assert without_title("### Hook\n// Title: kept\n") == "### Hook\n// Title: kept\n"


def new_project(client, headers, **data):
    response = client.post("/api/storyboards", headers=headers, json={"title": "Pico weather station", **data})
    assert response.status_code == 201, response.text
    return response.json()


def script_of(client, headers, project_id):
    return client.get(f"/api/script/storyboards/{project_id}/markdown", headers=headers).json()["markdown"]


class TestListing:
    def test_lists_filmcolabs_templates(self, client, auth_headers):
        templates = client.get("/api/templates", headers=auth_headers).json()["templates"]
        assert [t["key"] for t in templates] == ["tutorial", "build", "review", "short", "livestream"]
        assert all(not t["mine"] for t in templates)
        assert templates[0]["name"] == "Tutorial" and templates[0]["target_seconds"] == 480

    def test_needs_an_account(self, client):
        assert client.get("/api/templates").status_code in (401, 403)


class TestStartingFromATemplate:
    def test_the_project_opens_with_scenes_and_shots(self, client, auth_headers):
        project = new_project(client, auth_headers, template="tutorial")
        script = script_of(client, auth_headers, project["id"])
        assert script.startswith("// Title: Pico weather station\n\n")
        assert "### Hook" in script
        scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
        assert len(scenes) >= 5 and all(scene["shots"] for scene in scenes)

    def test_sets_the_video_fields_it_names(self, client, auth_headers):
        project = new_project(client, auth_headers, template="tutorial")
        assert project["video_format"] == "tutorial"
        assert project["target_seconds"] == 480
        assert project["hook_style"] == "Show the result first"

    def test_fields_sent_with_the_project_win(self, client, auth_headers):
        project = new_project(client, auth_headers, template="tutorial", target_seconds=300, video_format=None)
        assert project["target_seconds"] == 300 and project["video_format"] is None

    def test_no_template_is_a_blank_script(self, client, auth_headers):
        project = new_project(client, auth_headers)
        assert project["video_format"] is None
        scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
        assert scenes == []

    def test_an_unknown_template_makes_no_project(self, client, auth_headers):
        response = client.post("/api/storyboards", headers=auth_headers, json={"title": "X", "template": "nope"})
        assert response.status_code == 404
        assert client.get("/api/storyboards", headers=auth_headers).json()["storyboards"] == []


class TestYourOwnTemplates:
    def test_save_a_project_and_start_from_it(self, client, premium_auth_headers):
        headers = premium_auth_headers
        source = new_project(client, headers, template="build")
        client.put(f"/api/script/storyboards/{source['id']}/markdown", headers=headers,
                   json={"markdown": "// Title: Pico weather station\n\n### Cold open\n! TALKING HEAD\nHi, I'm Kev.\n\n### Sponsor\n! TALKING HEAD\nThanks to our sponsor.\n"})
        saved = client.post("/api/templates", headers=headers,
                            json={"storyboard_id": source["id"], "name": "  My channel  "})
        assert saved.status_code == 201, saved.text
        template = saved.json()
        assert template["mine"] and template["name"] == "My channel" and template["key"] == f"mine-{template['id']}"
        assert template["video_format"] == "build"

        listed = client.get("/api/templates", headers=headers).json()["templates"]
        assert listed[-1]["key"] == template["key"]

        project = client.post("/api/storyboards", headers=headers,
                              json={"title": "Robot arm", "template": template["key"]}).json()
        script = script_of(client, headers, project["id"])
        assert script.startswith("// Title: Robot arm\n\n### Cold open")
        assert "Pico weather station" not in script
        assert project["video_format"] == "build"

    def test_someone_elses_template_is_not_yours(self, client, auth_headers, premium_auth_headers):
        source = new_project(client, premium_auth_headers, template="short")
        template = client.post("/api/templates", headers=premium_auth_headers,
                               json={"storyboard_id": source["id"], "name": "Mine"}).json()
        response = client.post("/api/storyboards", headers=auth_headers,
                               json={"title": "X", "template": template["key"]})
        assert response.status_code == 404
        assert client.delete(f"/api/templates/{template['id']}", headers=auth_headers).status_code == 404
        assert all(not t["mine"] for t in client.get("/api/templates", headers=auth_headers).json()["templates"])

    def test_only_your_projects_can_be_saved(self, client, auth_headers, premium_auth_headers):
        source = new_project(client, premium_auth_headers, template="short")
        response = client.post("/api/templates", headers=auth_headers,
                               json={"storyboard_id": source["id"], "name": "Copy"})
        assert response.status_code in (403, 404)

    def test_an_empty_script_is_not_saved(self, client, auth_headers):
        source = new_project(client, auth_headers)
        response = client.post("/api/templates", headers=auth_headers,
                               json={"storyboard_id": source["id"], "name": "Empty"})
        assert response.status_code == 400

    def test_delete_your_own(self, client, auth_headers):
        source = new_project(client, auth_headers, template="tutorial")
        template = client.post("/api/templates", headers=auth_headers,
                               json={"storyboard_id": source["id"], "name": "Mine"}).json()
        assert client.delete(f"/api/templates/{template['id']}", headers=auth_headers).status_code == 204
        assert all(not t["mine"] for t in client.get("/api/templates", headers=auth_headers).json()["templates"])
        # The project started from it keeps its script
        assert "### Hook" in script_of(client, auth_headers, source["id"])
