"""
The FilmColab MCP tools and resources.

build_server() takes a function that returns the API client for a request, so
the same tools serve stdio (one token from the environment) and HTTP (the
caller's own bearer token on each request).
"""
import base64
import json
import logging
from pathlib import Path
from typing import Any, Callable, Dict, List, Literal, Optional

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from app.api.storyboard_schemas import ProjectStage, VideoFormat
from app.api.workflow_schemas import StepStatus
from app.mcp_server.api import FilmColabAPI
from app.services.slides_from_script import join_blocks, split_blocks

logger = logging.getLogger(__name__)

ApiFor = Callable[[Context], FilmColabAPI]

INSTRUCTIONS = """FilmColab is a collaborative storyboard app for video production.
A storyboard holds scenes, and each scene holds shots (cards). The script is
md2script markdown: `### INT. PLACE - DAY` starts a scene, `! WIDE SHOT` starts
a shot (its camera direction), `## Title` names the shot, `@NAME` is a
character cue followed by dialogue, `>> CUT TO:` is a transition and `//`
lines are comments or front matter. YouTube-style scripts use plain section
headings (`### Hook`) and shot kinds such as `! TALKING HEAD`, `! B-ROLL`,
`! SCREEN RECORDING` and `! TOP DOWN`; `// B-roll: ...` and `// On screen: ...`
are cues inside a shot.

To edit a script, call get_script, change the markdown and pass all of it to
set_script: the cards are rebuilt from it exactly as the web editor does, and
anyone with the storyboard open sees the change live. Use the card tools for
targeted edits, and get_thumbnail_options / set_card_thumbnail for the
placeholder picture on a shot.

Each storyboard is one video moving through the workflow stages develop,
script, storyboard, rehearse, shoot, edit, publish and learn. Report your
progress: set_stage when the video moves on, list_steps then update_step to
start, finish or skip a step (with a link to what you made and a note), and
set_shot_status as shots are filmed and edited. Steps you finish are credited
to your API token's name on the workflow map.

Before writing anything for a video, call get_creative_direction and honour
it: locked fields are the creator's decisions and cannot be changed by you.
When you settle something (a title, a hook, a cut), add_decision logs it.
Each pipeline stage's output is a project document: write_document with its
kind (brief, talking_points, research, outline, hook, thumbnail,
script_review, fact_check, impact_score, shot_list, graphics, build_log,
script_notes, blog_post, description, social_posts, newsletter) saves the
whole markdown as that document, keeping the earlier text as a version, and
finishes the workflow step of the same key when there is one. Read earlier
stages with read_document instead of asking for files on disk.

Review notes and fact checks go on the script's lines: add_findings with
kind review or fact_check, each finding quoting the exact script text it is
about. set_impact_score records the verdict; while it is revise, the Publish
steps and documents are held for you until a re-score says ship or the
creator lets it through.

Write the publish pack in order (blog_post, description, social_posts,
newsletter); get_creative_direction lists required_mentions, and
get_publish_pack checks them before you finish.

A project can hold slides for Keynote: slide markdown where `---` lines
separate slides, `# Title` and `## Subtitle` start one, bullets follow, and
`<!-- transition: ... -->` / `<!-- build: ... -->` comments set animation.
get_slides reads them, set_slides writes the whole deck or one slide (the deck
it replaces is kept in History), list_slide_styles shows the animation styles,
and export_keynote makes the .key file. `// Slide: <title>` lines in the script
mark where each slide comes up."""


def _fields(**values) -> Dict[str, Any]:
    """Only the values that were given."""
    return {key: value for key, value in values.items() if value is not None}


async def _finish_step(api: FilmColabAPI, storyboard_id: int, key: str, document_id: int) -> bool:
    """Mark the workflow step with this key done, linking to the document; False when there is no such step."""
    steps = (await api.get(f"/storyboards/{storyboard_id}/steps", include_hidden="true"))["steps"]
    step = next((item for item in steps if item["key"] == key), None)
    if step is None:
        return False
    await api.put(f"/storyboards/{storyboard_id}/steps/{step['id']}", {
        "status": "done", "output_url": f"/storyboards/{storyboard_id}/documents#doc-{document_id}"})
    return True


def build_server(api_for: ApiFor, export_dir: Optional[Path] = None) -> MCPServer:
    """
    The MCP server. With export_dir (stdio, on the agent's machine), exports are
    saved there and the tool returns the path; otherwise they come back base64.
    """
    server = MCPServer(name="filmcolab", title="FilmColab", instructions=INSTRUCTIONS)

    # ---- storyboards ----

    @server.tool()
    async def list_storyboards(ctx: Context, include_archived: bool = False, page: int = 1,
                               video_format: Optional[VideoFormat] = None, series: Optional[str] = None) -> dict:
        """List the storyboards you own or collaborate on (20 per page), optionally of one format or series."""
        return await api_for(ctx).get("/storyboards", **_fields(
            include_archived=include_archived, page=page, video_format=video_format, series=series))

    @server.tool()
    async def get_storyboard(ctx: Context, storyboard_id: int) -> dict:
        """A storyboard's title, description, notes, settings and video attributes (format, series, tags...)."""
        return await api_for(ctx).get(f"/storyboards/{storyboard_id}")

    @server.tool()
    async def create_storyboard(ctx: Context, title: str, description: Optional[str] = None,
                                notes: Optional[str] = None, video_format: Optional[VideoFormat] = None,
                                series: Optional[str] = None, tags: Optional[List[str]] = None,
                                target_seconds: Optional[int] = None, hook_style: Optional[str] = None,
                                target_publish_date: Optional[str] = None) -> dict:
        """
        Create a storyboard. Account plans limit how many you can have. The
        video attributes say what kind of video it is: target_seconds is the
        planned length, hook_style how it opens (for example "question",
        "demo first", "result first"), target_publish_date is YYYY-MM-DD.
        """
        return await api_for(ctx).post("/storyboards", _fields(
            title=title, description=description, notes=notes, video_format=video_format, series=series,
            tags=tags, target_seconds=target_seconds, hook_style=hook_style,
            target_publish_date=target_publish_date))

    @server.tool()
    async def update_storyboard(ctx: Context, storyboard_id: int, title: Optional[str] = None,
                                description: Optional[str] = None, notes: Optional[str] = None,
                                video_format: Optional[VideoFormat] = None, series: Optional[str] = None,
                                tags: Optional[List[str]] = None, target_seconds: Optional[int] = None,
                                hook_style: Optional[str] = None, target_publish_date: Optional[str] = None) -> dict:
        """
        Change a storyboard's title, description, notes or video attributes;
        omitted fields are kept. tags replaces the whole list.
        """
        return await api_for(ctx).put(f"/storyboards/{storyboard_id}", _fields(
            title=title, description=description, notes=notes, video_format=video_format, series=series,
            tags=tags, target_seconds=target_seconds, hook_style=hook_style,
            target_publish_date=target_publish_date))

    # ---- creative direction and project documents (issues #455, #454, #463) ----

    @server.tool()
    async def get_creative_direction(ctx: Context, storyboard_id: int) -> dict:
        """
        Read this first. The video's creative direction (working title, A/B
        title, shortlist, pillar, audience, tone, mention limits, hook,
        thumbnail concept, notes) with the channel profile's defaults filled
        in, which fields are locked, and the decision log.
        """
        return await api_for(ctx).get(f"/storyboards/{storyboard_id}/direction/context")

    @server.tool()
    async def update_creative_direction(ctx: Context, storyboard_id: int, working_title: Optional[str] = None,
                                        ab_title: Optional[str] = None, title_shortlist: Optional[List[str]] = None,
                                        pillar: Optional[str] = None, audience: Optional[str] = None,
                                        tone: Optional[str] = None, mention_limits: Optional[str] = None,
                                        hook: Optional[str] = None, thumbnail: Optional[str] = None,
                                        notes: Optional[str] = None) -> dict:
        """
        Fill in or change creative direction fields that are not locked;
        omitted fields are kept. Changing a locked field is refused: suggest
        it with add_decision instead. Choosing a hook or thumbnail is logged.
        """
        body = await api_for(ctx).put(f"/storyboards/{storyboard_id}/direction", _fields(
            working_title=working_title, ab_title=ab_title, title_shortlist=title_shortlist, pillar=pillar,
            audience=audience, tone=tone, mention_limits=mention_limits, hook=hook, thumbnail=thumbnail,
            notes=notes))
        return {"fields": body["fields"], "locked": body["locked"]}

    @server.tool()
    async def add_decision(ctx: Context, storyboard_id: int, decision: str, why: Optional[str] = None) -> dict:
        """Add a row to the video's decision log: what was decided and why, credited to your token's name."""
        return await api_for(ctx).post(f"/storyboards/{storyboard_id}/direction/decisions",
                                       _fields(decision=decision, why=why))

    @server.tool()
    async def list_documents(ctx: Context, storyboard_id: int) -> dict:
        """
        The video's documents in pipeline order, each with its kind, title,
        status (draft or done), a one line summary and who wrote it last, and
        every kind a document can be.
        """
        body = await api_for(ctx).get(f"/storyboards/{storyboard_id}/documents")
        return {"documents": body["documents"], "kinds": [kind["key"] for kind in body["kinds"]]}

    @server.tool()
    async def read_document(ctx: Context, storyboard_id: int, kind: Optional[str] = None,
                            document_id: Optional[int] = None) -> dict:
        """A document's markdown, by its kind (such as "brief" or "fact_check") or its id from list_documents."""
        api = api_for(ctx)
        if document_id is not None:
            return await api.get(f"/storyboards/{storyboard_id}/documents/{document_id}")
        if not kind:
            raise ToolError("Give a kind (such as brief) or a document_id from list_documents.")
        return await api.get(f"/storyboards/{storyboard_id}/documents/kind/{kind}")

    @server.tool()
    async def write_document(ctx: Context, storyboard_id: int, kind: str, markdown: str,
                             title: Optional[str] = None, done: bool = False, finish_step: bool = True) -> dict:
        """
        Save the whole document of a kind, making it if the video has none.
        The text it replaces stays in the document's history. done marks it
        finished. With finish_step, the workflow step of the same key
        (research, outline, description, blog_post, social_posts, newsletter)
        is marked done with a link to the document. For a free-form note use
        add_note.
        """
        api = api_for(ctx)
        document = await api.put(f"/storyboards/{storyboard_id}/documents/kind/{kind}", _fields(
            markdown=markdown, title=title, status="done" if done else None))
        result = {key: document[key] for key in ("id", "kind", "title", "status", "words", "versions")}
        if finish_step:
            result["step_finished"] = await _finish_step(api, storyboard_id, kind, document["id"])
        return result

    @server.tool()
    async def add_note(ctx: Context, storyboard_id: int, title: str, markdown: str) -> dict:
        """Add a free-form note to the video's documents."""
        document = await api_for(ctx).post(f"/storyboards/{storyboard_id}/documents",
                                           {"kind": "note", "title": title, "markdown": markdown})
        return {key: document[key] for key in ("id", "kind", "title", "status")}

    # ---- script checks (issues #457, #463) ----

    @server.tool()
    async def add_findings(ctx: Context, storyboard_id: int, kind: Literal["review", "fact_check"],
                           findings: List[Dict[str, Any]], replace_earlier: bool = True) -> dict:
        """
        Post a pass of script review notes or fact checks. Each finding is
        {quote, finding, severity (high, medium or low; reviews), verdict
        (fact checks), source, suggestion}; quote is the exact script text it
        is about, so it shows on that line. With replace_earlier, the open
        findings of your earlier pass close (fixed where the text has gone).
        """
        result = await api_for(ctx).post(f"/storyboards/{storyboard_id}/findings", {
            "kind": kind, "findings": findings, "replace_earlier": replace_earlier})
        return {"counts": result["counts"],
                "unplaced": [f["quote"] for f in result["findings"] if f["status"] in ("open", "accepted")
                             and not f["placed"]]}

    @server.tool()
    async def list_findings(ctx: Context, storyboard_id: int, open_only: bool = True) -> dict:
        """The script's review notes and fact checks, with whether each is still on the page, and the impact score."""
        result = await api_for(ctx).get(f"/storyboards/{storyboard_id}/checks")
        keep = ("id", "kind", "pass_number", "quote", "finding", "severity", "verdict", "source", "suggestion",
                "status", "reason", "placed")
        findings = [{key: f[key] for key in keep} for f in result["findings"]
                    if not open_only or f["status"] in ("open", "accepted")]
        return {"findings": findings, "counts": result["counts"], "impact": result["impact"]}

    @server.tool()
    async def update_finding(ctx: Context, storyboard_id: int, finding_id: int,
                             status: Literal["open", "accepted", "fixed", "dismissed"],
                             reason: Optional[str] = None) -> dict:
        """Mark a finding fixed (after rewriting its line), dismissed with a reason, or open again."""
        return await api_for(ctx).put(f"/storyboards/{storyboard_id}/findings/{finding_id}",
                                      _fields(status=status, reason=reason))

    @server.tool()
    async def set_impact_score(ctx: Context, storyboard_id: int, verdict: Literal["ship", "revise"],
                               overall: Optional[int] = None, dimensions: Optional[List[Dict[str, Any]]] = None,
                               summary: Optional[str] = None) -> dict:
        """
        Record the impact score: verdict ship or revise, overall 0 to 100, and
        dimensions as [{name, score, weight, note}]. Revise holds the Publish
        steps until a later score says ship or the creator lets it through.
        """
        return await api_for(ctx).put(f"/storyboards/{storyboard_id}/impact", _fields(
            verdict=verdict, overall=overall, dimensions=dimensions, summary=summary))

    # ---- publish pack (issue #458) ----

    @server.tool()
    async def get_publish_pack(ctx: Context, storyboard_id: int) -> dict:
        """
        The blog post, description, social posts and newsletter in the order to
        write them (each links to the one before), with each required mention
        (a sponsor's product name or link) met or missing in each place.
        """
        result = await api_for(ctx).get(f"/storyboards/{storyboard_id}/publish-pack")
        result.pop("can_edit", None)
        return result

    @server.tool()
    async def add_required_mention(ctx: Context, storyboard_id: int, mention: str,
                                   places: Optional[List[Literal["description", "blog_post", "social_posts",
                                                                 "newsletter"]]] = None,
                                   note: Optional[str] = None) -> dict:
        """
        Add a must-have from a sponsor or client brief: words or a link that
        must appear in the given places (description, blog post and social
        posts unless named), with a note such as "in the first two lines".
        """
        return await api_for(ctx).post(f"/storyboards/{storyboard_id}/publish-requirements",
                                       _fields(mention=mention, places=places, note=note))

    # ---- ideas bank (issues #453, #463) ----

    @server.tool()
    async def list_ideas(ctx: Context, view: Literal["best", "open", "drafts", "done", "all"] = "best",
                         sort: Literal["rating", "priority", "date", "rank"] = "rating",
                         topic: Optional[str] = None, series: Optional[str] = None,
                         query: Optional[str] = None) -> dict:
        """
        Your ideas that are not projects yet. best is rated 4 or more and not
        done; open is open or in progress. Each has its rating, priority,
        status, topics and, once started, its storyboard_id.
        """
        body = await api_for(ctx).get("/ideas", **_fields(view=view, sort=sort, topic=topic, series=series, q=query))
        return {"ideas": body["ideas"], "counts": body["counts"], "topics": body["topics"], "series": body["series"]}

    @server.tool()
    async def add_idea(ctx: Context, title: str, body: Optional[str] = None, rating: Optional[int] = None,
                       priority: Optional[Literal["high", "medium", "low"]] = None, topics: Optional[List[str]] = None,
                       pillar: Optional[str] = None, audience: Optional[str] = None,
                       series: Optional[str] = None) -> dict:
        """Add an idea to the bank as a draft. rating is 1 to 5."""
        return await api_for(ctx).post("/ideas", _fields(title=title, body=body, rating=rating, priority=priority,
                                                         topics=topics, pillar=pillar, audience=audience,
                                                         series=series))

    @server.tool()
    async def update_idea(ctx: Context, idea_id: int, title: Optional[str] = None, body: Optional[str] = None,
                          status: Optional[Literal["draft", "open", "in_progress", "done", "dropped"]] = None,
                          rating: Optional[int] = None, priority: Optional[Literal["high", "medium", "low"]] = None,
                          starred: Optional[bool] = None, topics: Optional[List[str]] = None,
                          pillar: Optional[str] = None, audience: Optional[str] = None,
                          difficulty: Optional[str] = None, series: Optional[str] = None) -> dict:
        """Change an idea; omitted fields are kept. topics replaces the whole list."""
        return await api_for(ctx).put(f"/ideas/{idea_id}", _fields(
            title=title, body=body, status=status, rating=rating, priority=priority, starred=starred, topics=topics,
            pillar=pillar, audience=audience, difficulty=difficulty, series=series))

    @server.tool()
    async def start_project_from_idea(ctx: Context, idea_id: int) -> dict:
        """
        Make a storyboard from an idea, in the Develop stage, with its text as
        a note and its pillar and audience in the creative direction. The idea
        is marked in progress and linked to it. Returns the storyboard_id.
        """
        result = await api_for(ctx).post(f"/ideas/{idea_id}/start")
        return {"storyboard_id": result["storyboard_id"], "idea": result["idea"]}

    # ---- workflow: stage, steps, shot status (issue #200) ----

    @server.tool()
    async def get_workflow(ctx: Context, storyboard_id: int) -> dict:
        """
        Where a video is: its stage, every move between stages (oldest first)
        and its workflow steps, agent steps included.
        """
        api = api_for(ctx)
        storyboard = await api.get(f"/storyboards/{storyboard_id}")
        history = await api.get(f"/storyboards/{storyboard_id}/stage-history")
        steps = await api.get(f"/storyboards/{storyboard_id}/steps", include_hidden="true")
        return {"stage": storyboard.get("stage"), "stage_history": history["changes"],
                "steps": steps.get("steps", []), "done": steps.get("done"), "total": steps.get("total")}

    @server.tool()
    async def set_stage(ctx: Context, storyboard_id: int, stage: ProjectStage) -> dict:
        """Move the video to another workflow stage (owners and editors). The move is logged."""
        return await api_for(ctx).put(f"/storyboards/{storyboard_id}/stage", {"stage": stage})

    @server.tool()
    async def list_steps(ctx: Context, storyboard_id: int) -> dict:
        """The video's workflow steps in order, with status, who did each, when, link and note."""
        return await api_for(ctx).get(f"/storyboards/{storyboard_id}/steps", include_hidden="true")

    @server.tool()
    async def update_step(ctx: Context, storyboard_id: int, step: str, status: Optional[StepStatus] = None,
                          output_url: Optional[str] = None, note: Optional[str] = None) -> dict:
        """
        Start (running), finish (done), skip (skipped), flag for the person
        (waiting) or reopen (todo) a step, by its id or key from list_steps
        (for example "draft_script"). output_url links to what the step made:
        https:// or a FilmColab path such as /storyboards/12. note is a short
        remark. Omitted fields are kept.
        """
        api = api_for(ctx)
        step_id = step
        if not str(step).isdigit():
            steps = (await api.get(f"/storyboards/{storyboard_id}/steps", include_hidden="true"))["steps"]
            match = next((s for s in steps if s["key"] == step), None)
            if match is None:
                raise ToolError(f'No step "{step}". Keys: {", ".join(s["key"] for s in steps)}')
            step_id = match["id"]
        return await api.put(f"/storyboards/{storyboard_id}/steps/{step_id}", _fields(
            status=status, output_url=output_url, note=note))

    @server.tool()
    async def set_shot_status(ctx: Context, storyboard_id: int, card_id: int,
                              status: Literal["planned", "filmed", "pickup", "edited", "cut"],
                              note: Optional[str] = None) -> dict:
        """
        Mark a shot planned, filmed, pickup (needs a pickup shot), edited or cut
        (left out of the edit), with an optional note such as "take 3 is the one".
        """
        return await api_for(ctx).put(f"/storyboards/{storyboard_id}/cards/{card_id}", _fields(
            shot_status=status, shoot_note=note))

    @server.tool()
    async def get_edit_checklist(ctx: Context, storyboard_id: int) -> dict:
        """
        Everything left to do in the edit: open notes on the video's cuts (with
        the cut, the time and who wrote it), shots that need a pickup, and shots
        the Final Cut panel found no footage for (kind "footage").
        """
        return await api_for(ctx).get(f"/storyboards/{storyboard_id}/edit-checklist")

    # ---- published videos ----

    @server.tool()
    async def link_video(ctx: Context, storyboard_id: int, url: str,
                         kind: Optional[Literal["main", "short", "live"]] = None,
                         is_main: Optional[bool] = None, title: Optional[str] = None) -> dict:
        """
        Link a published YouTube video (URL or 11-character id) to a storyboard.
        Title and thumbnail are looked up; pass title to set it by hand. The
        first video linked becomes the main video; a /shorts/ link is a short.
        """
        return await api_for(ctx).post(f"/storyboards/{storyboard_id}/videos", _fields(
            url=url, kind=kind, is_main=is_main, title=title))

    @server.tool()
    async def list_videos(ctx: Context, storyboard_id: int) -> dict:
        """The published videos linked to a storyboard, main video first, with their YouTube links."""
        return await api_for(ctx).get(f"/storyboards/{storyboard_id}/videos")

    @server.tool()
    async def get_channel_learnings(ctx: Context) -> dict:
        """
        What the channel's published videos say so far: best and weakest
        formats, lengths and hook styles with sample sizes, and the top videos.
        Read `text` before planning a video (it is the user's own wording when
        they edited it). When `data.enough_data` is false there are fewer than
        five measured videos: don't draw conclusions from them.
        """
        return await api_for(ctx).get("/performance/learnings")

    @server.tool()
    async def get_video_stats(ctx: Context, storyboard_id: int) -> dict:
        """
        The storyboard's main published video with its numbers by day, at 24
        hours, 7 days and 28 days, and its title and thumbnail changes.
        Retention by scene is not available yet.
        """
        api = api_for(ctx)
        videos = (await api.get(f"/storyboards/{storyboard_id}/videos"))["videos"]
        main = next((video for video in videos if video["is_main"]), None)
        if main is None:
            raise ToolError("This storyboard has no published main video yet. Link one with link_video.")
        return {"video": main, **(await api.get(f"/storyboards/{storyboard_id}/videos/{main['id']}/stats"))}

    # ---- script ----

    @server.tool()
    async def get_script(ctx: Context, storyboard_id: int) -> str:
        """The storyboard's whole script as md2script markdown, exactly as written, comments included."""
        return (await api_for(ctx).get(f"/script/storyboards/{storyboard_id}/markdown"))["markdown"]

    @server.tool()
    async def set_script(ctx: Context, storyboard_id: int, markdown: str) -> dict:
        """
        Replace the storyboard's script with this markdown, kept exactly as
        given. Scenes and shots are matched to the existing cards by content, so
        unchanged and moved cards keep their pictures; changed ones are
        updated, new ones created and missing ones deleted. Returns counts and
        any parser warnings.
        """
        return await api_for(ctx).put(f"/script/storyboards/{storyboard_id}/markdown", {"markdown": markdown})

    # ---- cards ----

    @server.tool()
    async def list_cards(ctx: Context, storyboard_id: int) -> dict:
        """Scenes in order, each with its shots, including ids for the card tools."""
        return await api_for(ctx).get(f"/storyboards/{storyboard_id}/cards/hierarchy")

    @server.tool()
    async def create_card(ctx: Context, storyboard_id: int, title: str,
                          card_type: Literal["scene", "shot", "note"] = "shot",
                          parent_card_id: Optional[int] = None, markdown_content: Optional[str] = None,
                          camera_direction: Optional[str] = None, duration: Optional[int] = None,
                          position: Optional[int] = None) -> dict:
        """
        Add a card. A shot belongs to a scene (parent_card_id); without one it
        goes in a default scene. Position is 1-based within the scene (or among
        scenes); omit it to add at the end.
        """
        return await api_for(ctx).post(f"/storyboards/{storyboard_id}/cards", _fields(
            title=title, card_type=card_type, parent_card_id=parent_card_id,
            markdown_content=markdown_content, camera_direction=camera_direction,
            duration=duration, position=position,
        ))

    @server.tool()
    async def update_card(ctx: Context, storyboard_id: int, card_id: int, title: Optional[str] = None,
                          markdown_content: Optional[str] = None, camera_direction: Optional[str] = None,
                          duration: Optional[int] = None) -> dict:
        """Change a card's title, script text, camera direction or duration; omitted fields are kept."""
        return await api_for(ctx).put(f"/storyboards/{storyboard_id}/cards/{card_id}", _fields(
            title=title, markdown_content=markdown_content, camera_direction=camera_direction, duration=duration,
        ))

    @server.tool()
    async def delete_card(ctx: Context, storyboard_id: int, card_id: int) -> str:
        """Delete a card. Deleting a scene deletes its shots."""
        await api_for(ctx).delete(f"/storyboards/{storyboard_id}/cards/{card_id}")
        return f"Deleted card {card_id}"

    @server.tool()
    async def move_card(ctx: Context, storyboard_id: int, card_id: int, new_parent_card_id: int,
                        new_position: Optional[int] = None) -> dict:
        """Move a shot to a scene (it can be the same scene), at a 1-based position or the end."""
        return await api_for(ctx).post(f"/storyboards/{storyboard_id}/cards/{card_id}/move", _fields(
            new_parent_card_id=new_parent_card_id, new_position=new_position,
        ))

    # ---- thumbnails ----

    @server.tool()
    async def get_thumbnail_options(ctx: Context) -> dict:
        """The settings a card thumbnail can take (framing, people, background, camera...) and their defaults."""
        return await api_for(ctx).get("/placeholders/options")

    @server.tool()
    async def set_card_thumbnail(ctx: Context, storyboard_id: int, card_id: int,
                                 config: Optional[Dict[str, Any]] = None) -> dict:
        """
        Set a card's placeholder thumbnail from a config (see
        get_thumbnail_options; missing keys take their defaults). Pass no
        config to go back to the picture drawn from the camera direction.
        """
        card = await api_for(ctx).put(f"/storyboards/{storyboard_id}/cards/{card_id}",
                                      {"placeholder_config": config})
        return {"card_id": card["id"], "placeholder_config": card.get("placeholder_config")}

    # ---- exports and lists ----

    @server.tool()
    async def export_fcpxml(ctx: Context, storyboard_id: int) -> dict:
        """
        Export the storyboard for Final Cut Pro: a ZIP of the .fcpxml and its
        placeholder images. Saved to disk when the server runs locally,
        otherwise returned base64-encoded.
        """
        response = await api_for(ctx).request("GET", f"/export/storyboards/{storyboard_id}/fcpxml")
        filename = _attachment_name(response.headers.get("content-disposition"), f"storyboard_{storyboard_id}_fcpxml.zip")
        if export_dir is not None:
            path = Path(export_dir).expanduser() / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(response.content)
            logger.info("Saved FCPXML export to %s", path)
            return {"path": str(path), "bytes": len(response.content)}
        return {"filename": filename, "bytes": len(response.content),
                "zip_base64": base64.b64encode(response.content).decode("ascii")}

    @server.tool()
    async def get_shot_list(ctx: Context, storyboard_id: int) -> dict:
        """Every shot with its duration, camera direction, cast, locations and props."""
        return await api_for(ctx).get(f"/lists/storyboards/{storyboard_id}/shots", format="json")

    @server.tool()
    async def get_call_sheet(ctx: Context, storyboard_id: int) -> dict:
        """Characters with their actors, the scenes they are in and their screen time."""
        return await api_for(ctx).get(f"/lists/storyboards/{storyboard_id}/callsheet", format="json")

    # ---- slides (issue #450) ----

    @server.tool()
    async def get_slides(ctx: Context, storyboard_id: int) -> dict:
        """
        The project's slide markdown exactly as written, how many slides it has
        and the animation style it gets. Slides are separated by `---` lines.
        """
        deck = await api_for(ctx).get(f"/storyboards/{storyboard_id}/slides")
        return {key: deck.get(key) for key in ("markdown", "slides", "exists", "saved_at", "saved_by", "style_ref", "style")}

    @server.tool()
    async def set_slides(ctx: Context, storyboard_id: int, markdown: str, slide_number: Optional[int] = None) -> dict:
        """
        Write the slides. Without slide_number, markdown replaces the whole
        deck. With slide_number (1-based), it replaces just that slide, or adds
        a slide at the end when it is one more than the count. The deck before
        is always kept as a version, so it can be put back from History.
        """
        api = api_for(ctx)
        if slide_number is not None:
            current = (await api.get(f"/storyboards/{storyboard_id}/slides"))["markdown"]
            markdown = replace_slide(current, slide_number, markdown)
        deck = await api.put(f"/storyboards/{storyboard_id}/slides", {"markdown": markdown, "keep_version": True})
        return {"slides": deck["slides"], "saved_at": deck.get("saved_at")}

    @server.tool()
    async def list_slide_styles(ctx: Context) -> dict:
        """The built-in slide styles and your own (transitions and builds), with your default."""
        return await api_for(ctx).get("/slide-styles")

    @server.tool()
    async def export_keynote(ctx: Context, storyboard_id: int, aspect: Literal["16:9", "4:3"] = "16:9") -> dict:
        """
        Make the slides as a Keynote (.key) file in the deck's style. Saved to
        disk when the server runs locally, otherwise returned base64-encoded;
        either way slides_page links to the Slides page, whose Download menu
        gets the same file. Pictures that couldn't be found are listed in
        missing_pictures. Ticks the project's Make the slides step.
        """
        api = api_for(ctx)
        response = await api.request("GET", f"/storyboards/{storyboard_id}/slides/keynote", params={"aspect": aspect})
        filename = _attachment_name(response.headers.get("content-disposition"), f"slides_{storyboard_id}.key")
        result: Dict[str, Any] = {
            "filename": filename, "bytes": len(response.content),
            "slides_page": f"{api.base_url}/storyboards/{storyboard_id}/slides",
            "missing_pictures": _missing_pictures(response.headers.get("x-slides-missing")),
        }
        if export_dir is not None:
            path = Path(export_dir).expanduser() / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(response.content)
            logger.info("Saved Keynote export to %s", path)
            return {**result, "path": str(path)}
        return {**result, "key_base64": base64.b64encode(response.content).decode("ascii")}

    # ---- resources ----

    @server.resource("filmcolab://storyboards/{storyboard_id}/script", mime_type="text/markdown",
                     description="The storyboard's script as md2script markdown")
    async def script_resource(storyboard_id: int, ctx: Context) -> str:
        return (await api_for(ctx).get(f"/script/storyboards/{storyboard_id}/markdown"))["markdown"]

    @server.resource("filmcolab://storyboards/{storyboard_id}/cards", mime_type="application/json",
                     description="The storyboard's scenes and shots")
    async def cards_resource(storyboard_id: int, ctx: Context) -> dict:
        return await api_for(ctx).get(f"/storyboards/{storyboard_id}/cards/hierarchy")

    return server


def replace_slide(deck: str, number: int, markdown: str) -> str:
    """The deck with slide `number` (1-based) replaced by markdown, or added at the end when number is count + 1."""
    blocks, separators = split_blocks(deck)
    has_slides = bool((deck or "").strip())
    count = len(blocks) if has_slides else 0
    if number < 1 or number > count + 1:
        raise ToolError(f"There is no slide {number}: the deck has {count} slides. Use 1 to {count + 1}.")
    new_block = markdown.strip("\n").split("\n")
    if number <= count:
        # Keep the blank lines around the slide as they were
        old = blocks[number - 1]
        lead = next((i for i, line in enumerate(old) if line.strip()), len(old))
        trail = next((i for i, line in enumerate(reversed(old)) if line.strip()), 0)
        blocks[number - 1] = old[:lead] + new_block + (old[len(old) - trail:] if trail else [])
        return join_blocks(blocks, separators)
    if not has_slides:
        return "\n".join(new_block) + "\n"
    blocks[-1] = list(blocks[-1])
    while blocks[-1] and not blocks[-1][-1].strip():
        blocks[-1].pop()
    blocks[-1].append("")
    return join_blocks(blocks + [[""] + new_block + [""]], separators + ["---"])


def _missing_pictures(header: Optional[str]) -> List[Dict[str, Any]]:
    try:
        return json.loads(header) if header else []
    except ValueError:
        return []


def _attachment_name(disposition: Optional[str], fallback: str) -> str:
    """The filename from a Content-Disposition header, without any path."""
    if disposition and "filename=" in disposition:
        name = disposition.split("filename=", 1)[1].strip().strip('"')
        name = Path(name).name
        if name:
            return name
    return fallback
