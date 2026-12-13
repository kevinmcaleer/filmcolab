"""
Captions made from the script (issue #389).
"""
import xml.etree.ElementTree as ET

import pytest

from app.services.fcpxml_generator import CaptionSpan, captions_srt, script_captions, srt_time

SCRIPT = """### INT. WORKSHOP - DAY

! WIDE SHOT
## Intro

Hello and welcome.

! CLOSE UP
## Pins

The sensor has three pins.
// On screen: VCC GND DATA
"""


@pytest.fixture
def project(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    return project


def url(project):
    return f"/api/export/storyboards/{project['id']}/fcpxml/captions"


def test_captions_follow_the_export(client, auth_headers, project):
    response = client.get(url(project), headers=auth_headers)
    assert response.status_code == 200
    gap = ET.fromstring(response.text).find("resources/media/sequence/spine/gap")
    captions = gap.findall("caption")
    texts = [c.find("text/text-style").text for c in captions]
    assert any("Hello and welcome" in t for t in texts)
    assert any("three pins" in t for t in texts)
    assert not any("VCC" in t for t in texts), "cues aren't spoken"
    assert not any(t.startswith(("!", "#", "@")) or "Intro" in t for t in texts), texts
    assert all(c.get("role") == "iTT?captionFormat=ITT.en" for c in captions)
    timeline = client.get(f"/api/export/storyboards/{project['id']}/fcpxml/timeline", headers=auth_headers).json()
    intro = next(c for c in timeline["cards"] if c["title"] == "Intro")
    assert captions[0].get("offset") == f"{intro['start'] * 25 * 100}/2500s"


def test_srt_and_real_cut(client, auth_headers, project):
    scenes = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    pins = scenes[0]["shots"][1]
    client.put(f"/api/storyboards/{project['id']}/sequence-starts/{pins['id']}", headers=auth_headers,
               json={"sequence_name": "Cut 1", "start_seconds": 20})
    response = client.get(url(project), headers=auth_headers, params={"sequence": "Cut 1", "format": "srt"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/x-subrip")
    assert 'filename="Robot_arm.srt"' in response.headers["content-disposition"]
    body = response.text
    assert body.startswith("1\n00:00:00,000 --> 00:00:20,000\n")
    assert "00:00:20,000 -->" in body


def test_no_spoken_lines(client, auth_headers):
    empty = client.post("/api/storyboards", headers=auth_headers, json={"title": "Empty"}).json()
    assert client.get(url(empty), headers=auth_headers).status_code == 404
    assert client.get(url(empty), headers=auth_headers, params={"format": "doc"}).status_code == 422


def test_spoken_text_leaves_out_what_isnt_said():
    from app.services.fcpxml_generator import spoken_text
    assert spoken_text("! CLOSE UP\n## Pins\n@KEV\n(quietly)\nThree pins.\n// B-roll: x\n>> CUT TO:") == "Three pins."


def test_split_and_srt_times():
    spans = script_captions([("Hello.", 0, 4), ("", 4, 3), ("Bye.", 7, 0)])
    assert [(s.start, s.end, s.text) for s in spans] == [(0, 4, "Hello.")]
    assert srt_time(3725.5) == "01:02:05,500"
    assert captions_srt([CaptionSpan(1, 2.25, "Hi")]) == "1\n00:00:01,000 --> 00:00:02,250\nHi\n"
