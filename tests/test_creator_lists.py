"""The lists a solo creator needs, built from the script (issue #327)."""
from app.services.creator_lists import creator_lists, description_text, to_csv, to_html

SCRIPT = """// Title: Pico weather station

### Hook

! TALKING HEAD

Ever wanted to know if it's raining? Today we build a weather station.
// B-roll: the finished station on the windowsill
// On screen: Pico weather station

### Parts

! TOP DOWN

## Parts on the bench

Here's everything: a [Raspberry Pi Pico W](https://www.raspberrypi.com/pico) and a sensor.
// Part: BME280 sensor - https://shop.example.com/bme280
// Part: Four jumper wires
// Link: Code on GitHub https://github.com/kev/weather
// Part: BME280 sensor - https://shop.example.com/bme280

### Code

! SCREEN RECORDING

## Thonny

Open Thonny and paste in this code.

! B-ROLL

Rain on the window.

! LOWER THIRD
"""


def names(items):
    return [item.name for item in items]


def test_broll_comes_from_shots_and_cues_with_the_line_it_covers():
    broll = creator_lists(SCRIPT)["broll"]
    assert names(broll) == ["the finished station on the windowsill", "B-ROLL"]
    assert broll[0].detail.startswith("Ever wanted to know")
    assert (broll[0].shot, broll[0].section) == ("1.1", "Hook")
    assert (broll[1].detail, broll[1].shot) == ("Rain on the window.", "3.2")


def test_screen_recordings_and_graphics():
    lists = creator_lists(SCRIPT)
    assert names(lists["screen"]) == ["Thonny"]
    assert lists["screen"][0].detail == "Open Thonny and paste in this code."
    assert names(lists["graphics"]) == ["Pico weather station", "LOWER THIRD"]


def test_parts_and_links_once_each_in_order():
    links = creator_lists(SCRIPT)["links"]
    assert [(i.kind, i.name, i.url) for i in links] == [
        ("link", "Raspberry Pi Pico W", "https://www.raspberrypi.com/pico"),
        ("part", "BME280 sensor", "https://shop.example.com/bme280"),
        ("part", "Four jumper wires", ""),
        ("link", "Code on GitHub", "https://github.com/kev/weather"),
    ]


def test_description_text_is_ready_to_paste():
    assert description_text(creator_lists(SCRIPT)["links"]) == (
        "Parts\n- BME280 sensor: https://shop.example.com/bme280\n- Four jumper wires\n\n"
        "Links\n- Raspberry Pi Pico W: https://www.raspberrypi.com/pico\n- Code on GitHub: https://github.com/kev/weather\n"
    )
    assert description_text([]) == ""


def test_html_has_a_tick_box_per_row_and_escapes():
    items = creator_lists("! B-ROLL\n\n<b>Rain</b>\n// B-roll: <script>x</script>")["broll"]
    html = to_html("broll", items, 3)
    assert html.count('type="checkbox"') == 2
    assert "<script>" not in html and "&lt;script&gt;" in html
    assert "Copy for the description" in to_html("links", creator_lists(SCRIPT)["links"], 3)
    assert "No B-roll yet" in to_html("broll", [], 3)


def test_csv_rows():
    assert to_csv("links", creator_lists(SCRIPT)["links"]).splitlines()[1] == \
        "Link,Raspberry Pi Pico W,https://www.raspberrypi.com/pico,2.1,Parts"
    assert to_csv("screen", creator_lists(SCRIPT)["screen"]).splitlines()[0] == "Done,What,Covers,Shot,Section"


def test_lists_through_the_api_follow_the_script(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Pico"}).json()
    base = f"/api/lists/storyboards/{project['id']}"
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers, json={"markdown": SCRIPT})
    assert [i["name"] for i in client.get(f"{base}/screen?format=json", headers=auth_headers).json()["items"]] == ["Thonny"]
    text = client.get(f"{base}/links?format=text", headers=auth_headers)
    assert text.headers["content-type"].startswith("text/plain") and text.text.startswith("Parts\n")
    csv = client.get(f"{base}/broll?format=csv", headers=auth_headers)
    assert 'filename="Pico_broll.csv"' in csv.headers["content-disposition"]
    assert client.get(f"{base}/broll?format=text", headers=auth_headers).status_code == 400
    assert client.get(f"{base}/nonsense", headers=auth_headers).status_code == 422
    # The crew lists still answer on their own paths
    assert client.get(f"{base}/shots?format=json", headers=auth_headers).status_code == 200

    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=auth_headers,
               json={"markdown": "### Code\n\n! SCREEN RECORDING\n\n## Arduino IDE\n\nOpen it.\n"})
    assert [i["name"] for i in client.get(f"{base}/screen?format=json", headers=auth_headers).json()["items"]] == ["Arduino IDE"]


def test_other_peoples_lists_are_refused(client, auth_headers, premium_auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Pico"}).json()
    assert client.get(f"/api/lists/storyboards/{project['id']}/links", headers=premium_auth_headers).status_code == 403
