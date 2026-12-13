"""
Project covers (issue #479): the list sends each project the shots its tile
can draw a cover from, and a project can name one of its shots as the cover.
"""
SCRIPT = """### INT. WORKSHOP - DAY
! TALKING HEAD
Hello and welcome.

! B-ROLL
The robot arm and its servo.

### INT. BENCH - DAY
! TOP DOWN
A Pico on a breadboard.
"""


def make_project(client, headers, title="Robot arm", script=SCRIPT):
    project = client.post("/api/storyboards", json={"title": title}, headers=headers).json()
    if script:
        saved = client.put(f"/api/script/storyboards/{project['id']}/markdown", json={"markdown": script}, headers=headers)
        assert saved.status_code == 200
    return project


def listed(client, headers, project_id):
    projects = client.get("/api/storyboards", headers=headers).json()["storyboards"]
    return next(p for p in projects if p["id"] == project_id)


def shot_ids(client, headers, project_id):
    scenes = client.get(f"/api/storyboards/{project_id}/cards/hierarchy", headers=headers).json()["scenes"]
    return [shot["id"] for scene in scenes for shot in scene["shots"]]


def test_the_list_sends_the_first_shots_in_script_order(client, auth_headers):
    project = make_project(client, auth_headers)
    tile = listed(client, auth_headers, project["id"])
    assert [shot["id"] for shot in tile["cover_shots"]] == shot_ids(client, auth_headers, project["id"])
    assert tile["cover_shots"][1]["camera_direction"] == "B-ROLL"
    assert "servo" in tile["cover_shots"][1]["markdown_content"]
    assert tile["cover_card_id"] is None


def test_a_project_with_no_shots_sends_none(client, auth_headers):
    project = make_project(client, auth_headers, script=None)
    assert listed(client, auth_headers, project["id"])["cover_shots"] == []


def test_only_a_few_shots_and_only_their_first_lines_are_sent(client, auth_headers):
    script = "### INT. BENCH - DAY\n" + "".join(f"! CLOSE ON\nShot {n}. {'word ' * 100}\n\n" for n in range(8))
    project = make_project(client, auth_headers, script=script)
    shots = listed(client, auth_headers, project["id"])["cover_shots"]
    assert len(shots) == 5
    assert all(len(shot["markdown_content"]) <= 240 for shot in shots)


def test_the_chosen_cover_shot_comes_first(client, auth_headers):
    project = make_project(client, auth_headers)
    last = shot_ids(client, auth_headers, project["id"])[-1]
    saved = client.put(f"/api/storyboards/{project['id']}", json={"cover_card_id": last}, headers=auth_headers)
    assert saved.status_code == 200
    assert saved.json()["cover_card_id"] == last
    tile = listed(client, auth_headers, project["id"])
    assert tile["cover_card_id"] == last
    assert tile["cover_shots"][0]["id"] == last
    assert len(tile["cover_shots"]) == 3


def test_the_cover_goes_back_to_automatic(client, auth_headers):
    project = make_project(client, auth_headers)
    first, *_ = shot_ids(client, auth_headers, project["id"])
    client.put(f"/api/storyboards/{project['id']}", json={"cover_card_id": first}, headers=auth_headers)
    cleared = client.put(f"/api/storyboards/{project['id']}", json={"cover_card_id": None}, headers=auth_headers)
    assert cleared.json()["cover_card_id"] is None


def test_renaming_a_project_keeps_its_cover(client, auth_headers):
    project = make_project(client, auth_headers)
    first, *_ = shot_ids(client, auth_headers, project["id"])
    client.put(f"/api/storyboards/{project['id']}", json={"cover_card_id": first}, headers=auth_headers)
    renamed = client.put(f"/api/storyboards/{project['id']}", json={"title": "Renamed"}, headers=auth_headers)
    assert renamed.json()["cover_card_id"] == first


def test_the_cover_must_be_a_shot_of_this_project(client, auth_headers, premium_auth_headers):
    project = make_project(client, auth_headers)
    other = make_project(client, premium_auth_headers, title="Other")
    theirs = shot_ids(client, premium_auth_headers, other["id"])[0]
    refused = client.put(f"/api/storyboards/{project['id']}", json={"cover_card_id": theirs}, headers=auth_headers)
    assert refused.status_code == 404
    scene = client.get(f"/api/storyboards/{project['id']}/cards/hierarchy", headers=auth_headers).json()["scenes"][0]["id"]
    assert client.put(f"/api/storyboards/{project['id']}", json={"cover_card_id": scene},
                      headers=auth_headers).status_code == 404


def test_a_cover_shot_that_has_gone_falls_back_to_the_first_shots(client, auth_headers):
    project = make_project(client, auth_headers)
    last = shot_ids(client, auth_headers, project["id"])[-1]
    client.put(f"/api/storyboards/{project['id']}", json={"cover_card_id": last}, headers=auth_headers)
    shorter = SCRIPT.split("### INT. BENCH")[0]
    client.put(f"/api/script/storyboards/{project['id']}/markdown", json={"markdown": shorter}, headers=auth_headers)
    tile = listed(client, auth_headers, project["id"])
    assert [shot["camera_direction"] for shot in tile["cover_shots"]] == ["TALKING HEAD", "B-ROLL"]
