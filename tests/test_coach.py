"""The coach (epic #636, issues #626 and #627): a script review on the caller's own key, kept as findings."""
import asyncio
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.models import (AiUsage, ChannelLearnings, ChannelProfile, CollaborationRole, CreativeDirection,
                        ScriptFinding, Storyboard, StoryboardCollaborator)
from app.services import ai_keys, coach
from app.services import script_checks as checks
from app.services.ai_gateway import providers
from app.services.ai_gateway.providers import ProviderError, Reply

SECRET = "sk-test-0123456789abcdefWXYZ"
SCRIPT = ("// Title: Grover maps my room\n\n### Hook\n! TALKING HEAD\nHi everyone, welcome back to the channel.\n"
          "This rover has no camera, yet it drew my whole room.\n\n"
          "### The build\n! TOP DOWN\nIt runs at 150 megahertz with 520 kilobytes of memory.\n")
ANSWER = {
    "summary": "Open on the map, not the greeting.",
    "scores": [{"category": "hook", "score": 4}, {"category": "structure", "score": 7},
               {"category": "clarity", "score": 6}, {"category": "payoff", "score": 8},
               {"category": "ending", "score": 5}],
    "notes": [
        {"quote": "Hi everyone, welcome back to the channel.", "category": "hook", "severity": "high",
         "note": "The first line is a greeting, so a new viewer learns nothing.",
         "suggestion": "This rover drew my whole room without a camera."},
        {"quote": "It runs at 150 megahertz with 520 kilobytes of memory.", "category": "clarity",
         "severity": "low", "note": "Two numbers in one breath are hard to hold.", "suggestion": ""},
        {"quote": "anything", "category": "mystery", "severity": "low", "note": "Not a rubric item", "suggestion": ""},
        {"quote": "anything", "category": "hook", "severity": "low", "note": "  ", "suggestion": ""},
    ],
}


@pytest.fixture
def project(db, test_user):
    storyboard = Storyboard(title="Grover", user_id=test_user.id, script_markdown=SCRIPT,
                            script_saved_at=datetime(2026, 12, 16, 9, 0, tzinfo=timezone.utc))
    db.add(storyboard)
    db.commit()
    return storyboard


@pytest.fixture
def model(monkeypatch):
    """Stands in for the provider: records what the coach sent and answers with ANSWER."""
    box = SimpleNamespace(calls=[], answer=ANSWER, error=None)

    async def call(provider, key, model, system, prompt, schema, pictures=()):
        box.calls.append(SimpleNamespace(provider=provider, key=key, model=model, system=system, prompt=prompt,
                                         schema=schema))
        if box.error:
            raise box.error
        return Reply(json.dumps(box.answer), 2000, 600, model)

    monkeypatch.setattr(providers, "call", call)
    return box


@pytest.fixture
def connected(db, test_user, ai_master_key):
    return ai_keys.store_key(db, test_user, "anthropic", SECRET)


class TestRubric:
    def test_weights_and_overall(self):
        assert [item["key"] for item in coach.rubric_list()] == list(coach.CATEGORIES)
        rows = coach.dimensions_from(ANSWER["scores"] + [{"category": "pacing", "score": 9},
                                                         {"category": "hook", "score": 1}])
        assert [(row["name"], row["score"], row["weight"]) for row in rows] == [
            ("Hook", 4, 3), ("Structure", 7, 2), ("Clarity", 6, 2), ("Payoff", 8, 2), ("Ending", 5, 1)]
        assert coach.overall_of(rows) == 59
        assert coach.overall_of([]) is None
        assert coach.dimensions_from([{"category": "hook", "score": 14}, {"category": "ending", "score": "7"}]) == [
            {"name": "Hook", "score": 10, "weight": 3, "note": None}]

    def test_verdict(self):
        high, low = [{"severity": "high"}], [{"severity": "low"}]
        assert coach.verdict_of(59, low) == "revise"
        assert coach.verdict_of(85, high) == "revise"
        assert coach.verdict_of(85, low) == "ship" and coach.verdict_of(None, []) == "ship"

    def test_notes_drop_what_is_malformed(self):
        notes = coach.notes_from(ANSWER["notes"])
        assert [(note["category"], note["severity"], note["suggestion"]) for note in notes] == [
            ("hook", "high", "This rover drew my whole room without a camera."), ("clarity", "low", None)]
        many = [{"quote": "q", "category": "hook", "severity": "odd", "note": f"Note {n}", "suggestion": ""}
                for n in range(40)]
        kept = coach.notes_from(many)
        assert len(kept) == coach.MAX_NOTES and kept[0]["severity"] == "medium"

    def test_the_system_prompt_carries_the_rubric_and_the_tone(self):
        prompt = coach.system_prompt("gentle")
        assert all(f"- {key} (" in prompt for key in coach.CATEGORIES)
        assert coach.TONE_LINES["gentle"] in prompt and "{" not in prompt
        assert coach.TONE_LINES["direct"] in coach.system_prompt("unknown")

    def test_channel_rules_are_the_profile_notes(self, db, test_user, project):
        assert coach.channel_rules({}) == []
        db.add(ChannelProfile(user_id=test_user.id, voice="Warm and curious", pillars=["Robots"],
                              notes="- Never open with a greeting\n\n• Say MicroPython, not Python\n"))
        db.commit()
        context = coach.agent_context(db, project)
        assert coach.channel_rules(context) == ["Never open with a greeting", "Say MicroPython, not Python"]
        prompt = coach.review_prompt(project, context)
        assert "Project title: Grover" in prompt and "1. Never open with a greeting" in prompt
        assert "Warm and curious" in prompt and prompt.endswith("<script>\n" + SCRIPT + "\n</script>")


class TestReview:
    def test_a_review_becomes_findings_and_a_score(self, db, test_user, project, connected, model):
        review = asyncio.run(coach.review_script(db, project, test_user))
        sent = model.calls[0]
        assert (sent.provider, sent.key, sent.model) == ("anthropic", SECRET, "claude-sonnet-5-5")
        assert sent.schema is coach.SCHEMA and SCRIPT in sent.prompt and SECRET not in sent.prompt
        assert [finding.category for finding in review.findings] == ["hook", "clarity"]
        first = review.findings[0]
        assert (first.kind, first.written_by, first.written_source, first.written_model) == (
            "review", "Stanley", "agent", "Claude Sonnet 5.5")
        assert first.suggestion == "This rover drew my whole room without a camera." and first.status == "open"
        assert (review.score.verdict, review.score.overall, review.score.written_model) == (
            "revise", 59, "Claude Sonnet 5.5")
        assert review.score.summary == "Open on the map, not the greeting."
        # Advice only: a Revise from the coach does not hold the Publish steps, as an agent's does
        assert review.score.advisory is True and checks.publish_held(db, project.id) is False
        assert checks.score_dict(review.score)["holds_publish"] is False
        held = checks.set_score(db, project, "revise", 40, [], None, "Pipeline", "agent")
        assert checks.publish_held(db, project.id) is True and checks.score_dict(held)["advisory"] is False
        assert review.cost_microdollars == 2000 * 2 + 600 * 10
        usage = db.query(AiUsage).one()
        assert (usage.task, usage.storyboard_id, usage.user_id) == ("script_review", project.id, test_user.id)
        last = coach.last_review(db, project)
        assert last["model"] == "Claude Sonnet 5.5" and last["script_changed"] is False

    def test_a_second_review_replaces_the_first(self, db, test_user, project, connected, model):
        asyncio.run(coach.review_script(db, project, test_user))
        project.script_markdown = SCRIPT.replace("Hi everyone, welcome back to the channel.\n", "")
        db.commit()
        model.answer = {**ANSWER, "notes": ANSWER["notes"][1:2]}
        asyncio.run(coach.review_script(db, project, test_user))
        by_status = {finding.quote[:11]: finding.status for finding in db.query(ScriptFinding).all()
                     if finding.pass_number == 1}
        assert by_status == {"Hi everyone": "fixed", "It runs at ": "replaced"}
        assert db.query(ScriptFinding).filter(ScriptFinding.status == "open").count() == 1

    def test_last_review_knows_when_the_script_has_changed(self, db, test_user, project, connected, model):
        assert coach.last_review(db, project) is None
        asyncio.run(coach.review_script(db, project, test_user))
        project.script_saved_at = project.script_saved_at + timedelta(minutes=5)
        db.commit()
        assert coach.last_review(db, project)["script_changed"] is True

    def test_a_review_signed_before_the_name_is_still_the_last_review(self, db, project):
        checks.set_score(db, project, "revise", 50, [], None, "Coach", "agent", model="Claude Sonnet 5.5",
                         advisory=True)
        assert coach.last_review(db, project)["model"] == "Claude Sonnet 5.5"

    def test_estimate_names_the_model_and_a_cost(self, db, test_user, project, connected):
        told = coach.estimate(db, project, test_user)
        assert (told["provider"], told["model"], told["model_label"]) == (
            "anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5")
        assert 30_000 < told["estimate_microdollars"] < 40_000


class TestApi:
    def url(self, project, tail=""):
        return f"/api/storyboards/{project.id}/coach{tail}"

    def test_before_a_key(self, client, auth_headers, project, ai_master_key):
        body = client.get(self.url(project), headers=auth_headers).json()
        assert body["available"] is True and body["connected"] is False and body["can_review"] is True
        assert len(body["rubric"]) == 7 and body["rules"] == [] and body["last_review"] is None
        assert body["own_rules"] is True and body["learnings"] is False
        answer = client.post(self.url(project, "/review"), headers=auth_headers)
        assert answer.status_code == 409 and "Connect an AI" in answer.json()["detail"]

    def test_review(self, client, auth_headers, project, connected, model):
        before = client.get(self.url(project), headers=auth_headers).json()
        assert before["connected"] is True and before["model_label"] == "Claude Sonnet 5.5"
        assert {"id": "claude-opus-5-5", "label": "Claude Opus 5.5"} in before["models"]
        assert before["estimate_microdollars"] > 0
        answer = client.post(self.url(project, "/review"), headers=auth_headers)
        assert answer.status_code == 200 and SECRET not in answer.text
        body = answer.json()
        assert [finding["category"] for finding in body["findings"]] == ["hook", "clarity"]
        assert body["findings"][0]["written_model"] == "Claude Sonnet 5.5"
        assert body["impact"]["overall"] == 59 and body["impact"]["verdict"] == "revise"
        assert body["cost_microdollars"] == 10_000 and body["model_label"] == "Claude Sonnet 5.5"
        assert body["last_review"]["script_changed"] is False
        after = client.get(self.url(project), headers=auth_headers).json()
        assert after["last_review"]["model"] == "Claude Sonnet 5.5"
        # The Checks tab reads the same findings
        checks = client.get(f"/api/storyboards/{project.id}/checks", headers=auth_headers).json()
        assert len(checks["findings"]) == 2

    def test_an_empty_script_is_not_sent(self, client, db, auth_headers, project, connected, model):
        project.script_markdown = "### Hook\n"
        db.commit()
        answer = client.post(self.url(project, "/review"), headers=auth_headers)
        assert answer.status_code == 400 and "Write some of the script" in answer.json()["detail"]
        assert model.calls == []

    def test_what_the_gateway_raises_is_said_plainly(self, client, db, auth_headers, test_user, project, connected,
                                                     model, monkeypatch):
        model.error = ProviderError("anthropic", "no_credit")
        answer = client.post(self.url(project, "/review"), headers=auth_headers)
        assert answer.status_code == 502 and "out of credit" in answer.json()["detail"]
        model.error = None
        db.add(AiUsage(user_id=test_user.id, provider="anthropic", model="m", task="t", input_tokens=1,
                       output_tokens=1, cost_microdollars=6_000_000))
        db.commit()
        answer = client.post(self.url(project, "/review"), headers=auth_headers)
        assert answer.status_code == 402 and "monthly AI limit" in answer.json()["detail"]
        db.query(AiUsage).delete()
        db.commit()
        monkeypatch.setattr(coach.ai_gateway.settings, "AI_CALLS_PER_MINUTE", 0)
        assert client.post(self.url(project, "/review"), headers=auth_headers).status_code == 429

    def test_a_key_sealed_with_a_lost_master_key(self, client, auth_headers, project, connected, model,
                                                 monkeypatch):
        import base64
        import os
        monkeypatch.setattr(coach.ai_gateway.settings, "AI_KEYS_MASTER_KEY",
                            base64.b64encode(os.urandom(32)).decode("ascii"))
        answer = client.post(self.url(project, "/review"), headers=auth_headers)
        assert answer.status_code == 409 and "Add it again" in answer.json()["detail"]

    def test_each_person_spends_their_own_key(self, client, db, auth_headers, premium_auth_headers, premium_user,
                                              project, connected, model):
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=premium_user.id,
                                      role=CollaborationRole.EDITOR))
        db.commit()
        # An editor with no key of their own cannot spend the owner's
        answer = client.post(self.url(project, "/review"), headers=premium_auth_headers)
        assert answer.status_code == 409 and model.calls == []
        ai_keys.store_key(db, premium_user, "openai", "sk-other-0123456789abcdef")
        assert client.post(self.url(project, "/review"), headers=premium_auth_headers).status_code == 200
        assert (model.calls[0].provider, model.calls[0].key) == ("openai", "sk-other-0123456789abcdef")
        assert db.query(AiUsage).one().user_id == premium_user.id

    def test_viewers_and_strangers(self, client, db, auth_headers, premium_auth_headers, premium_user, pro_auth_headers,
                                   project, connected, model):
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        assert client.get(self.url(project), headers=premium_auth_headers).json()["can_review"] is False
        assert client.post(self.url(project, "/review"), headers=premium_auth_headers).status_code == 403
        assert client.get(self.url(project), headers=pro_auth_headers).status_code in (403, 404)
        assert client.post(self.url(project, "/review"), headers=pro_auth_headers).status_code in (403, 404)
        assert model.calls == []

    def test_needs_a_session_not_an_api_token(self, client, auth_headers, project, connected, model):
        token = client.post("/api/auth/tokens", json={"name": "Agent"}, headers=auth_headers).json()["token"]
        answer = client.post(self.url(project, "/review"), headers={"Authorization": f"Bearer {token}"})
        assert answer.status_code == 403 and model.calls == []


class TestRulesAndRubric:
    """Issue #627: the rubric and the channel's own rules go in every request, and a note names its rule."""

    def rules(self, db, user, text):
        db.add(ChannelProfile(user_id=user.id, notes=text))
        db.commit()

    def test_adding_a_rule_changes_the_next_review(self, db, test_user, project, connected, model):
        asyncio.run(coach.review_script(db, project, test_user))
        assert "own rules" not in model.calls[0].prompt
        self.rules(db, test_user, "Always show the finished build first\nNever open with a greeting")
        asyncio.run(coach.review_script(db, project, test_user))
        prompt = model.calls[1].prompt
        assert "The channel's own rules, numbered:\n1. Always show the finished build first\n" \
               "2. Never open with a greeting" in prompt
        assert '"notes"' not in prompt   # the rules are not sent twice as profile fields
        assert all(f"- {key} (" in model.calls[1].system for key in coach.CATEGORIES)
        assert '"rule"' in json.dumps(model.calls[1].schema)

    def test_a_note_names_the_rule_it_came_from(self, db, test_user, project, connected, model):
        self.rules(db, test_user, "Always show the finished build first\nNever open with a greeting")
        notes = [dict(ANSWER["notes"][0], rule=2), dict(ANSWER["notes"][1], rule=0)]
        model.answer = {**ANSWER, "notes": notes}
        review = asyncio.run(coach.review_script(db, project, test_user))
        assert [finding.rule for finding in review.findings] == ["Never open with a greeting", None]
        assert review.findings[0].category == "hook"
        dicts = [checks.finding_dict(finding, SCRIPT) for finding in review.findings]
        assert dicts[0]["rule"] == "Never open with a greeting" and dicts[1]["rule"] is None

    def test_a_rule_number_out_of_range_is_dropped(self):
        rules = ["One", "Two"]
        assert [coach.rule_of({"rule": value}, rules) for value in (1, 2, 3, 0, -1, "1", True, None)] == [
            "One", "Two", None, None, None, None, None, None]

    def test_locked_fields_are_stated_as_fixed(self, db, project):
        db.add(CreativeDirection(storyboard_id=project.id, working_title="Grover maps my room", hook="Show the map",
                                 locked=["working_title", "audience"]))
        db.commit()
        prompt = coach.review_prompt(project, coach.coach_context(db, project))
        fixed = prompt.split("Fixed for this video")[1].split("\n\n")[0]
        assert "never suggest changing them" in fixed and ": Grover maps my room" in fixed
        assert "(not filled in)" in fixed
        direction = prompt.split("Creative direction for this video:\n")[1].split("\n\n")[0]
        assert "Show the map" in direction and "Grover maps my room" not in direction

    def test_channel_learnings_are_sent_as_evidence(self, db, test_user, project):
        assert coach.coach_context(db, project)["learnings"] is None
        db.add(ChannelLearnings(user_id=test_user.id, text="Build-first openings hold 20% more viewers."))
        db.commit()
        prompt = coach.review_prompt(project, coach.coach_context(db, project))
        assert "<learnings>\nBuild-first openings hold 20% more viewers.\n</learnings>" in prompt
        assert "Channel learnings" in coach.system_prompt("direct")

    def test_answers_and_chats_carry_the_rubric(self):
        for system in (coach.answer_system_prompt("direct"), coach.chat_system_prompt("gentle")):
            assert all(f"- {key} (" in system for key in coach.CATEGORIES) and "{" not in system

    def test_the_panel_lists_the_owners_rules(self, client, db, auth_headers, premium_auth_headers, premium_user,
                                              test_user, project, ai_master_key):
        self.rules(db, test_user, "- Always show the finished build first\n")
        db.add(ChannelLearnings(user_id=test_user.id, text="Short videos do better."))
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=premium_user.id,
                                      role=CollaborationRole.EDITOR))
        db.commit()
        mine = client.get(f"/api/storyboards/{project.id}/coach", headers=auth_headers).json()
        assert mine["rules"] == ["Always show the finished build first"] and mine["own_rules"] is True
        assert mine["learnings"] is True
        theirs = client.get(f"/api/storyboards/{project.id}/coach", headers=premium_auth_headers).json()
        assert theirs["rules"] == mine["rules"] and theirs["own_rules"] is False


QUESTION = "This rover has no camera, yet it drew my whole room."
REPLY = {"answer": "Lead with the map. A viewer wants the result before the reason.",
         "suggestion": "My whole room, drawn by a rover with no camera."}


class TestCommentAnswers:
    """The coach answers a comment thread (ask-coach): its reply joins the thread, on the asker's key."""

    def url(self, project, thread_id=None, tail=""):
        base = f"/api/storyboards/{project.id}/comments"
        return base if thread_id is None else f"{base}/{thread_id}{tail}"

    def thread(self, client, project, headers, quote=QUESTION, content="Is this the hook, or should it go first?"):
        at = SCRIPT.index(quote) if quote else 0
        body = {"content": content, "anchor_from": at, "anchor_to": at + len(quote), "quote": quote}
        return client.post(self.url(project), json=body, headers=headers).json()

    def test_the_answer_is_a_reply_with_a_rewrite(self, client, db, auth_headers, project, connected, model):
        model.answer = REPLY
        thread = self.thread(client, project, auth_headers)
        answer = client.post(self.url(project, thread["id"], "/ask-coach"), headers=auth_headers)
        assert answer.status_code == 200
        reply = answer.json()["replies"][0]
        assert (reply["content"], reply["suggestion"], reply["ai_model"]) == (
            REPLY["answer"], REPLY["suggestion"], "Claude Sonnet 5.5")
        assert reply["username"] == "testuser" and answer.json()["ai_model"] is None
        sent = model.calls[0]
        assert sent.schema is coach.ANSWER_SCHEMA and SCRIPT in sent.prompt and SECRET not in sent.prompt
        assert f"<pinned>\n{QUESTION}\n</pinned>" in sent.prompt
        assert "testuser: Is this the hook, or should it go first?" in sent.prompt
        usage = db.query(AiUsage).one()
        assert (usage.task, usage.storyboard_id) == (coach.ANSWER_TASK, project.id)

    def test_a_follow_up_carries_the_thread_so_far(self, client, auth_headers, project, connected, model):
        model.answer = REPLY
        thread = self.thread(client, project, auth_headers)
        client.post(self.url(project, thread["id"], "/ask-coach"), headers=auth_headers)
        client.post(self.url(project), json={"content": "Shorter?", "parent_id": thread["id"]}, headers=auth_headers)
        again = client.post(self.url(project, thread["id"], "/ask-coach"), headers=auth_headers).json()
        assert [bool(reply["ai_model"]) for reply in again["replies"]] == [True, False, True]
        prompt = model.calls[1].prompt
        assert f"You, earlier: {REPLY['answer']} (You offered this rewrite: {REPLY['suggestion']})" in prompt
        assert prompt.rstrip().endswith("testuser: Shorter?\n</thread>")

    def test_no_rewrite_without_pinned_words_still_in_the_script(self, client, db, auth_headers, project, connected,
                                                                  model):
        model.answer = REPLY
        whole = self.thread(client, project, auth_headers, quote="", content="Is ten minutes too long?")
        reply = client.post(self.url(project, whole["id"], "/ask-coach"), headers=auth_headers).json()["replies"][0]
        assert reply["suggestion"] is None and "on the whole project" in model.calls[0].prompt
        pinned = self.thread(client, project, auth_headers)
        project.script_markdown = SCRIPT.replace(QUESTION, "A new line.")
        db.commit()
        reply = client.post(self.url(project, pinned["id"], "/ask-coach"), headers=auth_headers).json()["replies"][0]
        assert reply["suggestion"] is None
        model.answer = {"answer": "Keep it.", "suggestion": "  "}
        other = self.thread(client, project, auth_headers, quote="Hi everyone, welcome back to the channel.")
        reply = client.post(self.url(project, other["id"], "/ask-coach"), headers=auth_headers).json()["replies"][0]
        assert (reply["content"], reply["suggestion"]) == ("Keep it.", None)

    def test_its_reply_cannot_be_edited_but_the_asker_can_delete_it(self, client, auth_headers, project, connected,
                                                                    model):
        model.answer = REPLY
        thread = self.thread(client, project, auth_headers)
        reply = client.post(self.url(project, thread["id"], "/ask-coach"), headers=auth_headers).json()["replies"][0]
        edit = client.put(self.url(project, reply["id"]), json={"content": "I said so"}, headers=auth_headers)
        assert edit.status_code == 403 and "can't be edited" in edit.json()["detail"]
        assert client.delete(self.url(project, reply["id"]), headers=auth_headers).status_code == 204

    def test_who_may_ask_and_when(self, client, db, auth_headers, premium_auth_headers, premium_user, project,
                                  connected, model):
        model.answer = REPLY
        thread = self.thread(client, project, auth_headers)
        ask = self.url(project, thread["id"], "/ask-coach")
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        assert client.post(ask, headers=premium_auth_headers).status_code == 403
        token = client.post("/api/auth/tokens", json={"name": "Agent"}, headers=auth_headers).json()["token"]
        assert client.post(ask, headers={"Authorization": f"Bearer {token}"}).status_code == 403
        reply = client.post(ask, headers=auth_headers).json()["replies"][0]
        assert client.post(self.url(project, reply["id"], "/ask-coach"), headers=auth_headers).status_code == 404
        client.post(self.url(project, thread["id"], "/resolve"), headers=auth_headers)
        closed = client.post(ask, headers=auth_headers)
        assert closed.status_code == 400 and "Reopen" in closed.json()["detail"]
        assert len(model.calls) == 1

    def test_what_goes_wrong_is_said_plainly_and_adds_no_reply(self, client, db, auth_headers, project, model,
                                                                ai_master_key, test_user):
        thread = self.thread(client, project, auth_headers)
        ask = self.url(project, thread["id"], "/ask-coach")
        none = client.post(ask, headers=auth_headers)
        assert none.status_code == 409 and "Connect an AI" in none.json()["detail"]
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        model.error = ProviderError("anthropic", "busy")
        assert client.post(ask, headers=auth_headers).status_code == 502
        model.error, model.answer = None, {"answer": " ", "suggestion": "x"}
        assert client.post(ask, headers=auth_headers).status_code == 502
        assert client.get(self.url(project, thread["id"]), headers=auth_headers).json()["replies"] == []


class TestChat:
    """Talking to the coach in its panel: the chat lives in the browser, the answer can carry lines to add."""
    CHAT_ANSWER = {"answer": "Here is a cold open.", "script": "### Cold open\n! CLOSE UP\nThe rover draws the room.\n"}

    def url(self, project):
        return f"/api/storyboards/{project.id}/coach/chat"

    def test_the_turns_sent_are_trimmed_and_kept_in_order(self):
        many = [{"role": "you", "text": f"Message {n}"} for n in range(30)]
        turns = coach.chat_turns(many + [{"role": "robot", "text": "x"}, {"role": "you", "text": "  "}])
        assert len(turns) == 18 and turns[-1]["text"] == "Message 29"
        assert coach.chat_turns([{"role": "you", "text": "x" * 9000}])[0]["text"] == "x" * coach.MAX_CHAT_CHARACTERS

    def test_the_prompt_carries_the_script_the_place_and_the_chat(self, db, project):
        turns = [{"role": "you", "text": "Is this clear?"}, {"role": "coach", "text": "Mostly."},
                 {"role": "you", "text": "Add a line about memory"}]
        prompt = coach.chat_prompt(project, {}, turns, "The build", "520 kilobytes")
        assert SCRIPT in prompt and "cursor is in the section: The build" in prompt
        assert "<selected>\n520 kilobytes\n</selected>" in prompt
        assert prompt.endswith("The creator: Is this clear?\nYou: Mostly.\nThe creator: Add a line about memory\n</chat>")
        assert "before the first section" in coach.chat_prompt(project, {}, turns)
        assert "<selected>" not in coach.chat_prompt(project, {}, turns)

    def test_a_message_is_answered_on_the_callers_key(self, client, db, auth_headers, test_user, project, connected,
                                                      model):
        model.answer = self.CHAT_ANSWER
        body = {"messages": [{"role": "you", "text": "Write me a cold open"}], "section": "Hook", "selection": ""}
        answer = client.post(self.url(project), json=body, headers=auth_headers)
        assert answer.status_code == 200
        assert answer.json() == {"answer": "Here is a cold open.", "script": self.CHAT_ANSWER["script"].strip("\n"),
                                 "model_label": "Claude Sonnet 5.5", "cost_microdollars": answer.json()["cost_microdollars"]}
        call = model.calls[0]
        assert call.key == SECRET and call.schema == coach.CHAT_SCHEMA and "You are Stanley" in call.system
        assert "The creator: Write me a cold open" in call.prompt
        usage = db.query(AiUsage).one()
        assert usage.task == "coach_chat" and usage.storyboard_id == project.id and usage.user_id == test_user.id

    def test_nothing_is_sent_without_a_message_of_the_creators(self, client, auth_headers, project, connected, model):
        for messages in ([], [{"role": "you", "text": "  "}], [{"role": "you", "text": "Hi"}, {"role": "coach", "text": "Hello"}]):
            answer = client.post(self.url(project), json={"messages": messages}, headers=auth_headers)
            assert answer.status_code == 400 and "Write a message" in answer.json()["detail"]
        assert client.post(self.url(project), json={"messages": [{"role": "robot", "text": "Hi"}]},
                           headers=auth_headers).status_code == 422
        assert model.calls == []

    def test_what_goes_wrong_is_said_plainly(self, client, db, auth_headers, test_user, project, model,
                                             ai_master_key):
        body = {"messages": [{"role": "you", "text": "Hi"}]}
        none = client.post(self.url(project), json=body, headers=auth_headers)
        assert none.status_code == 409 and "Connect an AI" in none.json()["detail"]
        ai_keys.store_key(db, test_user, "anthropic", SECRET)
        model.error = ProviderError("anthropic", "busy")
        assert client.post(self.url(project), json=body, headers=auth_headers).status_code == 502
        model.error, model.answer = None, {"answer": " ", "script": ""}
        assert client.post(self.url(project), json=body, headers=auth_headers).status_code == 502
        # The empty answer was still paid for, so it is still counted
        assert db.query(AiUsage).count() == 1

    def test_only_editors_with_a_session(self, client, db, auth_headers, premium_auth_headers, premium_user,
                                         pro_auth_headers, project, connected, model):
        model.answer = self.CHAT_ANSWER
        body = {"messages": [{"role": "you", "text": "Hi"}]}
        db.add(StoryboardCollaborator(storyboard_id=project.id, user_id=premium_user.id,
                                      role=CollaborationRole.VIEWER))
        db.commit()
        assert client.post(self.url(project), json=body, headers=premium_auth_headers).status_code == 403
        assert client.post(self.url(project), json=body, headers=pro_auth_headers).status_code in (403, 404)
        token = client.post("/api/auth/tokens", json={"name": "Agent"}, headers=auth_headers).json()["token"]
        assert client.post(self.url(project), json=body,
                           headers={"Authorization": f"Bearer {token}"}).status_code in (401, 403)
        assert model.calls == []
