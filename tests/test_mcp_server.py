"""
Tests for the FilmColab MCP server (Issue #80): every tool against the test
database through the real API, the /mcp HTTP endpoint and the stdio entry.
"""
import asyncio
import base64
import io
import json
import zipfile

import httpx
import pytest
from fastapi.testclient import TestClient
from mcp import Client

from app.main import app
from app.mcp_server.api import FilmColabAPI, error_detail
from app.mcp_server.http import bearer_token
from app.mcp_server.server import _attachment_name, _missing_pictures, build_server, replace_slide
from app.services.websocket_manager import manager as ws_manager

SCRIPT = """// Title: Robot build

### INT. LAB - DAY

! WIDE SHOT
## Bench

@KEV
Hello there.

! CLOSE UP

The robot blinks.

### EXT. YARD - NIGHT

! TRACKING

Rain falls.
"""


@pytest.fixture
def token(client, auth_headers):
    return client.post("/api/auth/tokens", headers=auth_headers, json={"name": "MCP"}).json()["token"]


@pytest.fixture
def storyboard(client, auth_headers):
    return client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot build"}).json()


@pytest.fixture
def broadcasts(monkeypatch):
    sent = []

    async def record(storyboard_id, message, exclude=None):
        sent.append((storyboard_id, message["type"]))
    monkeypatch.setattr(ws_manager, "broadcast", record)
    return sent


def local_api(token):
    return FilmColabAPI("http://test", token, transport=httpx.ASGITransport(app=app))


def run_tools(token, calls, export_dir=None):
    """Run (tool, arguments) calls in one session; returns their results."""
    async def session():
        api = local_api(token)
        results = []
        async with Client(build_server(lambda ctx: api, export_dir=export_dir)) as client:
            for name, arguments in calls:
                results.append(await client.call_tool(name, arguments))
        return results
    return asyncio.run(session())


def call(token, name, export_dir=None, **arguments):
    result = run_tools(token, [(name, arguments)], export_dir)[0]
    assert not result.is_error, result.content[0].text
    if result.structured_content is not None:
        return result.structured_content.get("result", result.structured_content)
    text = result.content[0].text
    try:
        return json.loads(text)
    except ValueError:
        return text


def call_error(token, name, **arguments) -> str:
    result = run_tools(token, [(name, arguments)])[0]
    assert result.is_error
    return result.content[0].text


class TestWorkflowTools:
    """Issue #200: an agent reports where a video is in the workflow."""

    def test_stage_steps_and_shot_status(self, token, storyboard, client, auth_headers):
        sid = storyboard["id"]
        moved = call(token, "set_stage", storyboard_id=sid, stage="shoot")
        assert moved["stage"] == "shoot"
        started = call(token, "update_step", storyboard_id=sid, step="draft_script", status="running")
        assert started["status"] == "running" and started["kind"] == "agent"
        done = call(token, "update_step", storyboard_id=sid, step=str(started["id"]), status="done",
                    output_url=f"/storyboards/{sid}", note="First draft")
        # Credited to the token's name, not the person's
        assert done["done_by"] == "MCP" and done["note"] == "First draft"
        workflow = call(token, "get_workflow", storyboard_id=sid)
        assert workflow["stage"] == "shoot"
        assert [(c["from_stage"], c["to_stage"]) for c in workflow["stage_history"]] == [(None, "script"), ("script", "shoot")]
        assert any(s["key"] == "research" for s in workflow["steps"])  # agent steps included
        # Now an agent has run, the map shows the agent steps too
        assert client.get(f"/api/storyboards/{sid}/steps", headers=auth_headers).json()["agent_steps_hidden"] == 0
        assert len(call(token, "list_steps", storyboard_id=sid)["steps"]) == workflow["total"]

        call(token, "set_script", storyboard_id=sid, markdown=SCRIPT)
        shot = call(token, "list_cards", storyboard_id=sid)["scenes"][0]["shots"][0]
        marked = call(token, "set_shot_status", storyboard_id=sid, card_id=shot["id"], status="filmed", note="Take 2")
        assert marked["shot_status"] == "filmed" and marked["shoot_note"] == "Take 2"

        # The Edit checklist (#436) names the pickup
        call(token, "set_shot_status", storyboard_id=sid, card_id=shot["id"], status="pickup", note="Mic was off")
        checklist = call(token, "get_edit_checklist", storyboard_id=sid)
        assert checklist["count"] == 1
        assert checklist["items"][0]["kind"] == "pickup" and checklist["items"][0]["detail"] == "Mic was off"

    def test_unknown_step_lists_the_keys(self, token, storyboard):
        message = call_error(token, "update_step", storyboard_id=storyboard["id"], step="dance", status="done")
        assert 'No step "dance"' in message and "draft_script" in message

    def test_bad_stage_and_viewer_token(self, token, storyboard, client, db, premium_user, premium_auth_headers):
        assert call_error(token, "set_stage", storyboard_id=storyboard["id"], stage="party")
        from app.models import CollaborationRole, StoryboardCollaborator
        db.add(StoryboardCollaborator(storyboard_id=storyboard["id"], user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        viewer = client.post("/api/auth/tokens", headers=premium_auth_headers, json={"name": "Viewer bot"}).json()["token"]
        assert call(viewer, "get_workflow", storyboard_id=storyboard["id"])["stage"] == "script"
        assert "403" in call_error(viewer, "set_stage", storyboard_id=storyboard["id"], stage="edit")
        assert "403" in call_error(viewer, "update_step", storyboard_id=storyboard["id"], step="edit", status="done")


class TestStoryboardTools:
    def test_create_list_get_update(self, token):
        created = call(token, "create_storyboard", title="Pilot", description="Ep 1")
        assert created["title"] == "Pilot"
        listed = call(token, "list_storyboards")
        assert [s["title"] for s in listed["storyboards"]] == ["Pilot"]
        assert call(token, "get_storyboard", storyboard_id=created["id"])["description"] == "Ep 1"
        updated = call(token, "update_storyboard", storyboard_id=created["id"], notes="Shoot Tuesday")
        assert updated["notes"] == "Shoot Tuesday" and updated["title"] == "Pilot"

    def test_permission_errors_reach_the_agent(self, token, client, premium_auth_headers):
        other = client.post("/api/storyboards", headers=premium_auth_headers, json={"title": "Not yours"}).json()
        assert "403" in call_error(token, "get_storyboard", storyboard_id=other["id"])

    def test_missing_token(self, db):
        assert "No FilmColab API token" in call_error("", "list_storyboards")

    def test_unreachable_server(self, db):
        def refuse(request):
            raise httpx.ConnectError("refused")
        api = FilmColabAPI("http://nowhere", "fc_x", transport=httpx.MockTransport(refuse))

        async def session():
            async with Client(build_server(lambda ctx: api)) as client:
                return await client.call_tool("list_storyboards", {})
        result = asyncio.run(session())
        assert result.is_error and "Could not reach FilmColab" in result.content[0].text


class TestScriptTools:
    def test_round_trip_and_live_updates(self, token, storyboard, broadcasts):
        result = call(token, "set_script", storyboard_id=storyboard["id"], markdown=SCRIPT)
        assert (result["scenes"], result["shots"], result["created"]) == (2, 3, 5)
        assert result["warnings"] == []
        assert {kind for _, kind in broadcasts} == {"card_created"}

        cards = call(token, "list_cards", storyboard_id=storyboard["id"])
        scenes = cards["scenes"]
        assert [s["title"] for s in scenes] == ["INT. LAB - DAY", "EXT. YARD - NIGHT"]
        assert [(s["title"], s["camera_direction"]) for s in scenes[0]["shots"]] == [
            ("Bench", "WIDE SHOT"), ("CLOSE UP", "CLOSE UP")]
        assert scenes[0]["shots"][0]["markdown_content"] == "@KEV\nHello there."

        markdown = call(token, "get_script", storyboard_id=storyboard["id"])
        # The script comes back exactly as it was written (#295)
        assert markdown == SCRIPT

        # Modify and write back: one shot changes, one scene goes
        broadcasts.clear()
        edited = markdown.replace("Hello there.", "Hello, makers.").split("### EXT. YARD")[0]
        result = call(token, "set_script", storyboard_id=storyboard["id"], markdown=edited)
        assert (result["created"], result["updated"], result["deleted"]) == (0, 1, 1)
        assert ("card_updated" in {k for _, k in broadcasts}) and ("card_deleted" in {k for _, k in broadcasts})
        scenes = call(token, "list_cards", storyboard_id=storyboard["id"])["scenes"]
        assert len(scenes) == 1
        assert scenes[0]["shots"][0]["markdown_content"] == "@KEV\nHello, makers."

    def test_unchanged_script_changes_nothing(self, token, storyboard):
        call(token, "set_script", storyboard_id=storyboard["id"], markdown=SCRIPT)
        again = call(token, "get_script", storyboard_id=storyboard["id"])
        result = call(token, "set_script", storyboard_id=storyboard["id"], markdown=again)
        assert (result["created"], result["updated"], result["deleted"]) == (0, 0, 0)

    def test_new_shots_in_existing_scene_and_shot_removal(self, token, storyboard):
        call(token, "set_script", storyboard_id=storyboard["id"], markdown="### INT. A - DAY\n\n! WIDE\n\nOne.\n")
        result = call(token, "set_script", storyboard_id=storyboard["id"],
                      markdown="### INT. A - DAY\n\n! WIDE\n\nOne.\n\n! CLOSE\n\nTwo.\n")
        assert result["created"] == 1
        result = call(token, "set_script", storyboard_id=storyboard["id"], markdown="### INT. A - DAY\n")
        assert result["deleted"] == 2

    def test_viewer_cannot_set_script(self, token, client, premium_user, premium_auth_headers, auth_headers):
        other = client.post("/api/storyboards", headers=premium_auth_headers, json={"title": "Shared"}).json()
        client.post(f"/api/storyboards/{other['id']}/collaborators", headers=premium_auth_headers,
                    json={"username": "testuser", "role": "viewer"})
        assert "403" in call_error(token, "set_script", storyboard_id=other["id"], markdown=SCRIPT)

    def test_resources(self, token, storyboard):
        call(token, "set_script", storyboard_id=storyboard["id"], markdown=SCRIPT)

        async def session():
            api = local_api(token)
            async with Client(build_server(lambda ctx: api)) as client:
                script = await client.read_resource(f"filmcolab://storyboards/{storyboard['id']}/script")
                cards = await client.read_resource(f"filmcolab://storyboards/{storyboard['id']}/cards")
            return script.contents[0].text, json.loads(cards.contents[0].text)
        script, cards = asyncio.run(session())
        assert "### EXT. YARD - NIGHT" in script
        assert len(cards["scenes"]) == 2


class TestCardTools:
    def test_create_update_move_delete(self, token, storyboard):
        sid = storyboard["id"]
        scene_a = call(token, "create_card", storyboard_id=sid, title="INT. A - DAY", card_type="scene")
        scene_b = call(token, "create_card", storyboard_id=sid, title="INT. B - DAY", card_type="scene")
        shot = call(token, "create_card", storyboard_id=sid, title="Wide", parent_card_id=scene_a["id"],
                    camera_direction="WIDE SHOT", markdown_content="Hello.")
        assert shot["parent_card_id"] == scene_a["id"]

        updated = call(token, "update_card", storyboard_id=sid, card_id=shot["id"], duration=9)
        assert (updated["duration"], updated["title"]) == (9, "Wide")

        moved = call(token, "move_card", storyboard_id=sid, card_id=shot["id"], new_parent_card_id=scene_b["id"])
        assert moved["parent_card_id"] == scene_b["id"]

        assert call(token, "delete_card", storyboard_id=sid, card_id=scene_b["id"]) == f"Deleted card {scene_b['id']}"
        scenes = call(token, "list_cards", storyboard_id=sid)["scenes"]
        assert [s["title"] for s in scenes] == ["INT. A - DAY"]

    def test_validation_errors_are_readable(self, token, storyboard):
        message = call_error(token, "update_card", storyboard_id=storyboard["id"], card_id=1, title="")
        assert "title" in message.lower()


class TestThumbnailTools:
    def test_options_and_set_thumbnail(self, token, storyboard):
        options = call(token, "get_thumbnail_options")
        assert "groups" in options and "defaults" in options

        shot = call(token, "create_card", storyboard_id=storyboard["id"], title="Two", camera_direction="WIDE")
        result = call(token, "set_card_thumbnail", storyboard_id=storyboard["id"], card_id=shot["id"],
                      config={"framing": "two_shot", "people": 2, "label": "Bench"})
        assert result["placeholder_config"]["framing"] == "two_shot"
        assert result["placeholder_config"]["people"] == 2

        cleared = call(token, "set_card_thumbnail", storyboard_id=storyboard["id"], card_id=shot["id"])
        assert cleared["placeholder_config"] is None

    def test_bad_config_is_refused(self, token, storyboard):
        shot = call(token, "create_card", storyboard_id=storyboard["id"], title="Two")
        assert "422" in call_error(token, "set_card_thumbnail", storyboard_id=storyboard["id"],
                                   card_id=shot["id"], config={"people": 99})


class TestExportTools:
    def test_fcpxml_base64_over_http(self, token, storyboard):
        call(token, "set_script", storyboard_id=storyboard["id"], markdown=SCRIPT)
        result = call(token, "export_fcpxml", storyboard_id=storyboard["id"])
        assert result["filename"] == "Robot_build_fcpxml.zip"
        names = zipfile.ZipFile(io.BytesIO(base64.b64decode(result["zip_base64"]))).namelist()
        assert "Robot_build.fcpxml" in names

    def test_fcpxml_saved_locally(self, token, storyboard, tmp_path):
        call(token, "set_script", storyboard_id=storyboard["id"], markdown=SCRIPT)
        result = call(token, "export_fcpxml", export_dir=tmp_path, storyboard_id=storyboard["id"])
        assert result["path"] == str(tmp_path / "Robot_build_fcpxml.zip")
        assert zipfile.is_zipfile(result["path"])

    def test_shot_list_and_call_sheet(self, token, storyboard):
        call(token, "set_script", storyboard_id=storyboard["id"], markdown=SCRIPT)
        shots = call(token, "get_shot_list", storyboard_id=storyboard["id"])
        assert isinstance(shots, dict) and shots
        sheet = call(token, "get_call_sheet", storyboard_id=storyboard["id"])
        assert isinstance(sheet, dict)


DECK = """# Robot arm

## Under fifty pounds

---

# What you need

- A Pico
- Four servos
"""


class TestSlideTools:
    """Issue #450: an agent drafts and exports the project's slides."""

    def test_set_get_and_one_slide(self, token, storyboard, client, auth_headers):
        sb = storyboard["id"]
        assert call(token, "get_slides", storyboard_id=sb)["exists"] is False
        assert call(token, "set_slides", storyboard_id=sb, markdown=DECK)["slides"] == 2
        deck = call(token, "get_slides", storyboard_id=sb)
        assert (deck["markdown"], deck["slides"], deck["exists"]) == (DECK, 2, True)
        assert deck["style"]["ref"] == "builtin:wipe-and-fade"

        assert call(token, "set_slides", storyboard_id=sb, markdown="# Parts\n\n- A Pico", slide_number=2)["slides"] == 2
        assert call(token, "set_slides", storyboard_id=sb, markdown="# Thanks", slide_number=3)["slides"] == 3
        text = call(token, "get_slides", storyboard_id=sb)["markdown"]
        assert "# Parts\n\n- A Pico" in text and text.endswith("---\n\n# Thanks\n") and "Four servos" not in text
        # Every write keeps the deck before, even seconds apart, so each can be put back
        versions = client.get(f"/api/storyboards/{sb}/slides/versions", headers=auth_headers).json()
        assert len(versions) == 2
        assert "There is no slide 9" in call_error(token, "set_slides", storyboard_id=sb, markdown="# X", slide_number=9)

    def test_viewers_read_but_cannot_write(self, token, client, premium_auth_headers):
        other = client.post("/api/storyboards", headers=premium_auth_headers, json={"title": "Shared"}).json()
        client.put(f"/api/storyboards/{other['id']}/slides", headers=premium_auth_headers, json={"markdown": DECK})
        client.post(f"/api/storyboards/{other['id']}/collaborators", headers=premium_auth_headers,
                    json={"username": "testuser", "role": "viewer"})
        assert call(token, "get_slides", storyboard_id=other["id"])["slides"] == 2
        assert "403" in call_error(token, "set_slides", storyboard_id=other["id"], markdown="# Mine")

    def test_list_styles(self, token):
        styles = call(token, "list_slide_styles")
        assert styles["default_ref"] is None or styles["default_ref"].startswith("builtin:")
        assert [s["ref"] for s in styles["styles"]][:2] == ["builtin:wipe-and-fade", "builtin:plain"]

    def test_export_keynote_base64_and_saved(self, token, storyboard, tmp_path):
        sb = storyboard["id"]
        call(token, "set_slides", storyboard_id=sb, markdown=DECK + "\n![](https://example.com/x.png)\n")
        result = call(token, "export_keynote", storyboard_id=sb, aspect="4:3")
        assert result["filename"] == "Robot build.key"
        assert result["slides_page"] == f"http://test/storyboards/{sb}/slides"
        assert zipfile.is_zipfile(io.BytesIO(base64.b64decode(result["key_base64"])))
        assert [m["slide"] for m in result["missing_pictures"]] == [2]
        saved = call(token, "export_keynote", export_dir=tmp_path, storyboard_id=sb)
        assert saved["path"] == str(tmp_path / "Robot build.key") and zipfile.is_zipfile(saved["path"])
        steps = {s["key"]: s for s in call(token, "list_steps", storyboard_id=sb)["steps"]}
        assert steps["make_slides"]["status"] == "done"

    def test_replace_slide_keeps_the_rest_as_typed(self):
        assert replace_slide("", 1, "# Only\n") == "# Only\n"
        assert replace_slide("# A\n\n- one\n", 2, "# B") == "# A\n\n- one\n\n---\n\n# B\n"
        assert replace_slide("# A\n\n---\n\n# B\n", 1, "# Z") == "# Z\n\n---\n\n# B\n"
        with pytest.raises(Exception):
            replace_slide("# A", 0, "# B")
        assert _missing_pictures("not json") == [] and _missing_pictures(None) == []


class TestHttpEndpoint:
    HEADERS = {"accept": "application/json, text/event-stream", "content-type": "application/json",
               "mcp-protocol-version": "2025-06-18"}

    def rpc(self, client, token, method, params=None):
        body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
        response = client.post("/mcp", headers={**self.HEADERS, "authorization": f"Bearer {token}"}, json=body)
        assert response.status_code == 200, response.text
        return response.json()["result"]

    def test_requires_bearer_token(self, db):
        with TestClient(app) as client:
            response = client.post("/mcp", json={})
        assert response.status_code == 401
        assert response.headers["www-authenticate"] == "Bearer"

    def test_tools_run_as_the_caller(self, token, storyboard):
        with TestClient(app) as client:
            tools = self.rpc(client, token, "tools/list")["tools"]
            assert "set_script" in {t["name"] for t in tools}
            result = self.rpc(client, token, "tools/call",
                              {"name": "set_script", "arguments": {"storyboard_id": storyboard["id"], "markdown": SCRIPT}})
            assert not result.get("isError")
            assert json.loads(result["content"][0]["text"])["scenes"] == 2

            # Someone else's token sees their own permissions
            denied = self.rpc(client, "fc_wrong", "tools/call",
                              {"name": "get_script", "arguments": {"storyboard_id": storyboard["id"]}})
            assert denied["isError"] and "401" in denied["content"][0]["text"]

    def test_not_running_without_lifespan(self, db):
        response = TestClient(app).post("/mcp", headers={"authorization": "Bearer x"}, json={})
        assert response.status_code == 503


class TestHelpers:
    def test_bearer_token(self):
        assert bearer_token("Bearer fc_abc") == "fc_abc"
        assert bearer_token("bearer  fc_abc ") == "fc_abc"
        assert bearer_token("Basic xyz") == ""
        assert bearer_token(None) == ""

    def test_attachment_name(self):
        assert _attachment_name('attachment; filename="A_fcpxml.zip"', "x") == "A_fcpxml.zip"
        assert _attachment_name('attachment; filename="../../etc/passwd"', "x") == "passwd"
        assert _attachment_name(None, "fallback.zip") == "fallback.zip"

    def test_error_detail(self):
        assert error_detail(httpx.Response(404, json={"detail": "Card not found"})) == "Card not found"
        assert error_detail(httpx.Response(422, json={"detail": [
            {"loc": ["body", "title"], "msg": "too short"}]})) == "title: too short"
        assert error_detail(httpx.Response(500, text="boom")) == "boom"

    def test_stdio_entry_builds_from_environment(self, monkeypatch, tmp_path):
        from app.mcp_server import __main__ as entry
        seen = {}

        def fake_run(self, transport="stdio"):
            seen["transport"] = transport
        monkeypatch.setattr(type(build_server(lambda ctx: None)), "run", fake_run)
        monkeypatch.setenv("FILMCOLAB_URL", "http://localhost:8000/")
        monkeypatch.setenv("FILMCOLAB_API_TOKEN", "fc_x")
        monkeypatch.setenv("FILMCOLAB_EXPORT_DIR", str(tmp_path))
        entry.main()
        assert seen["transport"] == "stdio"


class TestDocumentAndDirectionTools:
    """Issues #454, #455, #463: the pipeline writes into the project, not into files."""

    def test_a_pipeline_run_leaves_every_stage_on_the_project(self, token, storyboard, client, auth_headers):
        sid = storyboard["id"]
        direction = call(token, "get_creative_direction", storyboard_id=sid)
        assert list(direction)[0] == "creative_direction" and direction["locked"] == []
        stages = ["brief", "talking_points", "research", "outline", "hook", "thumbnail", "script_review",
                  "fact_check", "impact_score", "blog_post", "description", "social_posts", "newsletter"]
        for kind in stages:
            written = call(token, "write_document", storyboard_id=sid, kind=kind, markdown=f"# {kind}\n\nText.")
            assert written["kind"] == kind
        listed = call(token, "list_documents", storyboard_id=sid)
        assert {doc["kind"] for doc in listed["documents"]} == set(stages)
        assert all(doc["updated_source"] == "assistant" for doc in listed["documents"])
        steps = {step["key"]: step for step in call(token, "list_steps", storyboard_id=sid)["steps"]}
        assert steps["research"]["status"] == "done" and steps["research"]["done_by"] == "MCP"
        assert "/documents#doc-" in steps["newsletter"]["output_url"]

    def test_rewrite_keeps_history_and_reads_back(self, token, storyboard):
        sid = storyboard["id"]
        first = call(token, "write_document", storyboard_id=sid, kind="brief", markdown="v1", finish_step=False)
        assert "step_finished" not in first
        second = call(token, "write_document", storyboard_id=sid, kind="brief", markdown="v2", done=True,
                      title="Brief - Grover")
        assert second["step_finished"] is False and second["status"] == "done"
        assert call(token, "read_document", storyboard_id=sid, kind="brief")["markdown"] == "v2"
        assert call(token, "read_document", storyboard_id=sid, document_id=first["id"])["title"] == "Brief - Grover"
        note = call(token, "add_note", storyboard_id=sid, title="Ideas", markdown="More")
        assert note["kind"] == "note"
        assert "Give a kind" in call_error(token, "read_document", storyboard_id=sid)
        assert "Unknown kind" in call_error(token, "write_document", storyboard_id=sid, kind="poem", markdown="x")

    def test_findings_and_the_impact_score(self, token, storyboard, client, auth_headers):
        sid = storyboard["id"]
        call(token, "set_script", storyboard_id=sid, markdown="### Hook\n! TALKING HEAD\nIt runs at 150 megahertz.\n")
        posted = call(token, "add_findings", storyboard_id=sid, kind="fact_check", findings=[
            {"quote": "150 megahertz", "finding": "Check the clock", "verdict": "Unclear"},
            {"quote": "not in the script", "finding": "Lost"}])
        assert posted["counts"]["open"] == 2 and posted["unplaced"] == ["not in the script"]
        listed = call(token, "list_findings", storyboard_id=sid)
        assert [f["placed"] for f in listed["findings"]] == [True, False]
        fixed = call(token, "update_finding", storyboard_id=sid, finding_id=listed["findings"][1]["id"], status="dismissed",
                     reason="Cut")
        assert fixed["status"] == "dismissed"
        score = call(token, "set_impact_score", storyboard_id=sid, verdict="revise", overall=50,
                     dimensions=[{"name": "Hook", "score": 5}])
        assert score["holds_publish"] is True
        assert "409" in call_error(token, "write_document", storyboard_id=sid, kind="newsletter", markdown="x")
        assert call(token, "list_findings", storyboard_id=sid, open_only=False)["impact"]["verdict"] == "revise"

    def test_publish_pack_and_required_mentions(self, token, storyboard):
        sid = storyboard["id"]
        added = call(token, "add_required_mention", storyboard_id=sid, mention="XIAO RP2350", places=["description"],
                     note="First two lines")
        assert added["requirements"][0]["checks"] == {"description": "not_written"}
        assert call(token, "get_creative_direction", storyboard_id=sid)["required_mentions"][0]["mention"] == \
            "XIAO RP2350"
        call(token, "write_document", storyboard_id=sid, kind="description", markdown="No name here")
        packed = call(token, "get_publish_pack", storyboard_id=sid)
        assert packed["missing"] == 1 and [i["kind"] for i in packed["items"]][0] == "blog_post"
        assert "can_edit" not in packed

    def test_locked_fields_hold_against_the_assistant(self, token, storyboard, client, auth_headers):
        sid = storyboard["id"]
        client.put(f"/api/storyboards/{sid}/direction", json={"working_title": "Mine", "lock": ["working_title"]},
                   headers=auth_headers)
        filled = call(token, "update_creative_direction", storyboard_id=sid, hook="Map first", audience="Makers")
        assert filled["fields"]["hook"] == "Map first" and filled["locked"] == ["working_title"]
        message = call_error(token, "update_creative_direction", storyboard_id=sid, working_title="Theirs")
        assert "409" in message and "working title" in message
        row = call(token, "add_decision", storyboard_id=sid, decision="Try title B", why="Shorter")
        assert row["decided_by"] == "MCP"
        context = call(token, "get_creative_direction", storyboard_id=sid)
        assert context["creative_direction"]["working_title"] == "Mine"
        assert [d["decision"] for d in context["decisions"]][-1] == "Try title B"


class TestIdeaTools:
    """Issues #453, #463: the ideation agent keeps ideas in the bank."""

    def test_add_rank_and_start(self, token, client, auth_headers):
        idea = call(token, "add_idea", title="Pico W arm", body="Servo arm.\n\nMore.", rating=5, priority="high",
                    topics=["Robots"], pillar="Hero")
        call(token, "add_idea", title="Quiet one", rating=2)
        best = call(token, "list_ideas")
        assert [i["title"] for i in best["ideas"]] == ["Pico W arm"] and best["counts"]["all"] == 2
        changed = call(token, "update_idea", idea_id=idea["id"], status="open", starred=True)
        assert changed["status"] == "open" and changed["starred"] is True
        started = call(token, "start_project_from_idea", idea_id=idea["id"])
        assert started["idea"]["status"] == "in_progress"
        sid = started["storyboard_id"]
        assert client.get(f"/api/storyboards/{sid}", headers=auth_headers).json()["stage"] == "develop"
        again = call_error(token, "start_project_from_idea", idea_id=idea["id"])
        assert "already a project" in again
        assert call(token, "list_ideas", view="all", query="quiet")["ideas"][0]["title"] == "Quiet one"
