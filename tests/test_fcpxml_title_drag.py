"""
Dragging a line of the script onto the Final Cut timeline as a title (issue #386).
"""
import xml.etree.ElementTree as ET

import pytest

from app.services.fcpxml_generator import FCPXMLGenerator


@pytest.fixture
def project(client, auth_headers):
    return client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()


def url(project_id, **query):
    return f"/api/export/storyboards/{project_id}/fcpxml/title", query


def test_a_line_becomes_a_basic_title_compound_clip(client, auth_headers, project):
    path, query = url(project["id"], text="VCC · GND & DATA <pins>", seconds=4)
    response = client.get(path, headers=auth_headers, params=query)
    assert response.status_code == 200
    root = ET.fromstring(response.text)
    effect = root.find("resources/effect")
    assert effect.get("name") == "Basic Title"
    title = root.find("resources/media/sequence/spine/title")
    assert title.get("ref") == effect.get("id") and title.get("duration") == "10000/2500s"
    assert title.find("text/text-style").text == "VCC · GND & DATA <pins>"
    clip = root.find("ref-clip")
    assert clip.get("ref") == root.find("resources/media").get("id")
    assert root.find("library") is None and root.find("event") is None
    assert title.find("param[@name='Position']") is None


def test_lower_third_sits_low_and_smaller():
    xml = FCPXMLGenerator(storyboard_title="T").generate_title_clip("Kev McAleer\nMaker", 3, lower_third=True)
    root = ET.fromstring(xml)
    title = root.find("resources/media/sequence/spine/title")
    assert title.find("param[@name='Position']").get("value") == "0 -380"
    assert title.find("text-style-def/text-style").get("fontSize") == "48"
    assert title.find("text/text-style").text == "Kev McAleer Maker"


def test_short_lengths_are_half_a_second_at_least():
    root = ET.fromstring(FCPXMLGenerator(storyboard_title="T").generate_title_clip("Hi", 0.1))
    assert root.find("ref-clip").get("duration") == "1200/2500s"


@pytest.mark.parametrize("query", [{"text": ""}, {"text": "   "}, {"text": "x" * 501},
                                   {"text": "Hi", "seconds": 0}, {"text": "Hi", "seconds": 61}])
def test_bad_requests(client, auth_headers, project, query):
    path, _ = url(project["id"])
    assert client.get(path, headers=auth_headers, params=query).status_code == 422


def test_needs_access(client, auth_headers, pro_auth_headers, project):
    path, query = url(project["id"], text="Hi")
    assert client.get(path, headers=pro_auth_headers, params=query).status_code in (403, 404)
    assert client.get(path, params=query).status_code == 401
