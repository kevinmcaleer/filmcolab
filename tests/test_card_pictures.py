"""Your own picture on a shot (issue #329)."""
import io
import zipfile

import pytest
from PIL import Image

from app.models import Card
from app.services import card_pictures
from app.services.card_pictures import (
    LONG_EDGE, PictureError, is_picture_key, picture_link_opens, picture_url, prepare_picture,
)


def image_bytes(fmt="PNG", size=(640, 360), mode="RGB", colour=(200, 40, 40)):
    out = io.BytesIO()
    Image.new(mode, size, colour if mode == "RGB" else (200, 40, 40, 0)).save(out, fmt)
    return out.getvalue()


@pytest.fixture
def storage(cut_storage):
    return cut_storage


@pytest.fixture
def shot(client, auth_headers):
    project = client.post("/api/storyboards", headers=auth_headers, json={"title": "Robot arm"}).json()["id"]
    saved = client.put(f"/api/script/storyboards/{project}/markdown", headers=auth_headers,
                       json={"markdown": "### Hook\n\n! TALKING HEAD\n@KEV\nHello.\n\n! TOP DOWN\nThe servo.\n"})
    assert saved.status_code == 200
    scenes = client.get(f"/api/storyboards/{project}/cards/hierarchy", headers=auth_headers).json()["scenes"]
    return project, scenes[0]["shots"][0]["id"]


def put_picture(client, headers, project, card_id, data, name="shot.png", kind="image/png"):
    return client.put(f"/api/storyboards/{project}/cards/{card_id}/picture", headers=headers,
                      files={"file": (name, data, kind)})


def shots(client, headers, project):
    return client.get(f"/api/storyboards/{project}/cards/hierarchy", headers=headers).json()["scenes"][0]["shots"]


# ---- Preparing an upload ----

def test_a_big_picture_is_made_smaller_and_saved_as_jpeg():
    picture = prepare_picture(image_bytes(size=(4000, 3000)))
    assert (picture.width, picture.height) == (LONG_EDGE, 1440)
    assert Image.open(io.BytesIO(picture.data)).format == "JPEG"


def test_a_transparent_screenshot_gets_a_white_background():
    picture = prepare_picture(image_bytes(mode="RGBA", size=(20, 10)))
    assert Image.open(io.BytesIO(picture.data)).getpixel((5, 5)) >= (250, 250, 250)


def test_a_phone_photo_is_turned_the_right_way_up():
    out = io.BytesIO()
    exif = Image.Exif()
    exif[0x0112] = 6  # rotated 90 degrees
    Image.new("RGB", (400, 200)).save(out, "JPEG", exif=exif)
    picture = prepare_picture(out.getvalue())
    assert (picture.width, picture.height) == (200, 400)


@pytest.mark.parametrize("data, message", [
    (b"", "empty"),
    (b"not a picture at all", "isn't a picture"),
    (b"%PDF-1.4 hello", "isn't a picture"),
])
def test_things_that_are_not_pictures_are_refused(data, message):
    with pytest.raises(PictureError, match=message):
        prepare_picture(data)


def test_an_unaccepted_format_is_refused():
    with pytest.raises(PictureError, match="JPEG, PNG"):
        prepare_picture(image_bytes(fmt="TIFF"))


def test_too_big_a_file_is_refused(monkeypatch):
    monkeypatch.setattr(card_pictures, "MAX_UPLOAD_BYTES", 100)
    with pytest.raises(PictureError, match="too big"):
        prepare_picture(image_bytes())


def test_too_many_pixels_is_refused(monkeypatch):
    monkeypatch.setattr(card_pictures, "MAX_SOURCE_PIXELS", 100)
    with pytest.raises(PictureError, match="too many pixels"):
        prepare_picture(image_bytes())


# ---- Signed links ----

def test_a_link_lasts_until_the_end_of_tomorrow_and_stays_the_same_all_day():
    key = "pictures/1/2-abc.jpg"
    morning, evening = 86400 * 100 + 60, 86400 * 100 + 80000
    assert picture_url(key, now=morning) == picture_url(key, now=evening)
    expires = 86400 * 102
    signature = picture_url(key, now=morning).split("&s=")[1]
    assert picture_link_opens(key, expires, signature, now=evening)
    assert not picture_link_opens(key, expires, signature, now=expires + 1)
    assert not picture_link_opens("pictures/1/3-abc.jpg", expires, signature, now=evening)
    assert not picture_link_opens(key, expires + 86400, signature, now=evening)
    assert picture_url(None) is None


@pytest.mark.parametrize("key, ok", [
    ("pictures/1/2-abc.jpg", True),
    ("pictures/1/../2.jpg", False),
    ("cuts/1/source.mp4", False),
    ("pictures/x/2-abc.jpg", False),
    ("pictures/1/2-abc.png", False),
])
def test_only_picture_keys_are_served(key, ok):
    assert is_picture_key(key) is ok


# ---- The API ----

def test_an_editor_puts_a_picture_on_a_shot_and_it_survives_a_reload(client, auth_headers, storage, shot):
    project, card_id = shot
    response = put_picture(client, auth_headers, project, card_id, image_bytes(size=(1280, 720)))
    assert response.status_code == 200
    body = response.json()
    assert body["picture_url"].startswith("/api/pictures/pictures/")
    assert (body["picture_width"], body["picture_height"]) == (1280, 720)
    assert "picture_key" not in body

    reloaded = shots(client, auth_headers, project)[0]
    assert reloaded["picture_url"] == body["picture_url"]
    picture = client.get(reloaded["picture_url"])
    assert picture.status_code == 200
    assert picture.headers["content-type"] == "image/jpeg"
    assert "immutable" in picture.headers["cache-control"]
    # The other shot keeps its drawing
    assert shots(client, auth_headers, project)[1]["picture_url"] is None


def test_a_picture_link_needs_its_signature(client, auth_headers, storage, shot):
    project, card_id = shot
    url = put_picture(client, auth_headers, project, card_id, image_bytes()).json()["picture_url"]
    assert client.get(url.split("&s=")[0] + "&s=" + "0" * 32).status_code == 403
    assert client.get(url.split("?")[0]).status_code == 403
    assert client.get("/api/pictures/cuts/1/source.mp4?e=1&s=x").status_code == 404


def test_a_new_picture_replaces_the_old_file(client, auth_headers, storage, shot, db):
    project, card_id = shot
    put_picture(client, auth_headers, project, card_id, image_bytes())
    first = db.get(Card, card_id).picture_key
    put_picture(client, auth_headers, project, card_id, image_bytes(colour=(0, 0, 255)))
    db.expire_all()
    second = db.get(Card, card_id).picture_key
    assert first != second
    assert storage.local_path(first) is None
    assert storage.local_path(second) is not None


def test_removing_the_picture_goes_back_to_the_drawing(client, auth_headers, storage, shot, db):
    project, card_id = shot
    put_picture(client, auth_headers, project, card_id, image_bytes())
    key = db.get(Card, card_id).picture_key
    response = client.delete(f"/api/storyboards/{project}/cards/{card_id}/picture", headers=auth_headers)
    assert response.status_code == 200
    assert response.json()["picture_url"] is None
    assert storage.local_path(key) is None


def test_deleting_the_shot_deletes_its_picture(client, auth_headers, storage, shot, db):
    project, card_id = shot
    put_picture(client, auth_headers, project, card_id, image_bytes())
    key = db.get(Card, card_id).picture_key
    assert client.delete(f"/api/storyboards/{project}/cards/{card_id}", headers=auth_headers).status_code == 204
    assert storage.local_path(key) is None


def test_a_file_that_is_not_a_picture_is_refused_with_a_reason(client, auth_headers, storage, shot):
    project, card_id = shot
    response = put_picture(client, auth_headers, project, card_id, b"#!/bin/sh\necho hi\n", "evil.png", "image/png")
    assert response.status_code == 422
    assert "isn't a picture" in response.json()["detail"]


def test_viewers_see_pictures_but_cannot_change_them(client, auth_headers, premium_auth_headers, storage, shot):
    project, card_id = shot
    url = put_picture(client, auth_headers, project, card_id, image_bytes()).json()["picture_url"]
    added = client.post(f"/api/storyboards/{project}/collaborators", headers=auth_headers,
                        json={"username": "premiumuser", "role": "viewer"})
    assert added.status_code == 201
    seen = shots(client, premium_auth_headers, project)[0]
    assert seen["picture_url"] == url
    assert put_picture(client, premium_auth_headers, project, card_id, image_bytes()).status_code == 403
    assert client.delete(f"/api/storyboards/{project}/cards/{card_id}/picture",
                         headers=premium_auth_headers).status_code == 403


def test_strangers_cannot_add_pictures(client, auth_headers, pro_auth_headers, storage, shot):
    project, card_id = shot
    assert put_picture(client, pro_auth_headers, project, card_id, image_bytes()).status_code in (403, 404)


def test_the_final_cut_export_carries_your_picture(client, auth_headers, storage, shot):
    project, card_id = shot
    put_picture(client, auth_headers, project, card_id, image_bytes())
    response = client.get(f"/api/export/storyboards/{project}/fcpxml", headers=auth_headers)
    assert response.status_code == 200, response.text
    names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
    assert any(name.startswith("Media/shot_") and name.endswith(".jpg") for name in names)
    assert any(name.startswith("Media/placeholder_") for name in names)
