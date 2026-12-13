"""
Tests for the layered placeholder generator (Issue #78).
"""
import base64
import io
import json
import random
import typing
import zipfile

import pytest
from fastapi import status
from PIL import Image

from app.models import Storyboard, Card, CardType
from app.services.placeholder_layers import (
    OPTION_GROUPS,
    SIZES,
    PlaceholderConfig,
    card_placeholder,
    config_from_camera_direction,
    decode_config,
    encode_config,
    render_placeholder,
)

CHOICES = {
    name: list(typing.get_args(field.annotation))
    for name, field in PlaceholderConfig.model_fields.items()
    if typing.get_origin(field.annotation) is typing.Literal
}
CHOICES["people"] = list(range(0, 5))
CHOICES["sky"] = [False, True]


def open_png(data: bytes) -> Image.Image:
    img = Image.open(io.BytesIO(data))
    assert img.format == "PNG"
    return img


def assert_drawn(config: PlaceholderConfig) -> None:
    img = open_png(render_placeholder(config))
    assert img.size == SIZES[config.orientation]
    # Something other than flat canvas was drawn
    assert len(img.convert("L").getcolors(maxcolors=4096) or range(4097)) > 1


class TestRendering:
    """Every option renders, alone and in combination."""

    @pytest.mark.parametrize("name,value", [(n, v) for n, values in CHOICES.items() for v in values])
    def test_each_option(self, name, value):
        assert_drawn(PlaceholderConfig(**{name: value}))

    def test_random_combinations(self):
        rng = random.Random(78)
        for _ in range(300):
            config = PlaceholderConfig(
                **{name: rng.choice(values) for name, values in CHOICES.items()},
                label=rng.choice([None, "", "Hero enters", "Ünïcödé ✓", "x" * 60]),
            )
            assert_drawn(config)

    def test_label_changes_image(self):
        plain = render_placeholder(PlaceholderConfig())
        labelled = render_placeholder(PlaceholderConfig(label="Scene 1"))
        assert plain != labelled

    def test_same_config_same_image(self):
        config = PlaceholderConfig(framing="wide", people=3, sky=True)
        assert render_placeholder(config) == render_placeholder(config.model_copy())

    def test_rejects_out_of_range(self):
        with pytest.raises(ValueError):
            PlaceholderConfig(people=5)
        with pytest.raises(ValueError):
            PlaceholderConfig(label="x" * 61)
        with pytest.raises(ValueError):
            PlaceholderConfig(framing="dutch")


class TestOptionsSchema:
    """The editor's option groups match the config model."""

    def test_every_field_has_a_control(self):
        names = [f["name"] for group in OPTION_GROUPS for f in group["fields"]]
        assert sorted(names) == sorted(PlaceholderConfig.model_fields)

    def test_select_options_match_literals(self):
        for group in OPTION_GROUPS:
            for field in group["fields"]:
                if field["type"] == "select":
                    assert [value for value, _ in field["options"]] == CHOICES[field["name"]]


class TestCameraDirectionDefaults:
    @pytest.mark.parametrize("direction,expected", [
        (None, {"framing": "medium"}),
        ("WIDE SHOT", {"framing": "wide", "background": "exterior", "sky": True}),
        ("CLOSE UP on Bob", {"framing": "close_up"}),
        ("ECU eyes", {"framing": "extreme_close_up", "background": "none"}),
        ("TWO SHOT", {"framing": "two_shot", "people": 2}),
        ("OTS", {"framing": "ots"}),
        ("HIGH ANGLE", {"angle": "high"}),
        ("AERIAL drone", {"angle": "aerial", "framing": "wide"}),
        ("MS, slow PAN left", {"framing": "medium", "move": "pan"}),
        ("MCU PUSH IN", {"framing": "medium_close_up", "move": "dolly"}),
        ("CU ZOOM", {"framing": "close_up", "move": "zoom"}),
    ])
    def test_defaults(self, direction, expected):
        config = config_from_camera_direction(direction)
        for key, value in expected.items():
            assert getattr(config, key) == value


class TestEncoding:
    def test_round_trip(self):
        config = PlaceholderConfig(framing="pov", people=0, label="Hello / world?")
        assert decode_config(encode_config(config)) == config

    def test_defaults_encode_short(self):
        assert decode_config(encode_config(PlaceholderConfig())) == PlaceholderConfig()

    @pytest.mark.parametrize("bad", ["!!!", "bm90IGpzb24", "WzFd"])  # junk, "not json", "[1]"
    def test_decode_rejects(self, bad):
        with pytest.raises(ValueError):
            decode_config(bad)


class TestCardPlaceholder:
    def test_uses_config_when_set(self):
        config = PlaceholderConfig(orientation="portrait")
        img = open_png(card_placeholder(config.model_dump(), "WIDE"))
        assert img.size == SIZES["portrait"]

    def test_falls_back_to_camera_direction(self):
        from app.services.placeholder_generator import generate_placeholder
        assert card_placeholder(None, "WIDE") == generate_placeholder("WIDE")


class TestPlaceholderAPI:
    def test_image_with_config(self, client):
        encoded = encode_config(PlaceholderConfig(orientation="square"))
        response = client.get(f"/api/placeholders/image?config={encoded}")
        assert response.status_code == status.HTTP_200_OK
        assert response.headers["content-type"] == "image/png"
        assert open_png(response.content).size == SIZES["square"]

    def test_image_with_bad_config(self, client):
        response = client.get("/api/placeholders/image?config=!!!")
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    def test_image_with_invalid_values(self, client):
        encoded = base64.urlsafe_b64encode(json.dumps({"people": 9}).encode()).decode()
        response = client.get(f"/api/placeholders/image?config={encoded}")
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    def test_image_without_config_unchanged(self, client):
        from app.services.placeholder_generator import generate_placeholder
        response = client.get("/api/placeholders/image?camera_direction=WIDE")
        assert response.content == generate_placeholder("WIDE")

    def test_options(self, client):
        data = client.get("/api/placeholders/options").json()
        assert data["groups"] == OPTION_GROUPS
        assert data["defaults"] == PlaceholderConfig().model_dump()

    def test_defaults(self, client):
        data = client.get("/api/placeholders/defaults?camera_direction=TWO SHOT").json()
        assert data["framing"] == "two_shot"
        assert data["people"] == 2


def make_shot(db, user, **fields):
    sb = Storyboard(user_id=user.id, title="Placeholder test")
    db.add(sb)
    db.commit()
    scene = Card(storyboard_id=sb.id, title="Scene", position=1, card_type=CardType.SCENE)
    db.add(scene)
    db.commit()
    shot = Card(storyboard_id=sb.id, title="Shot", position=1, card_type=CardType.SHOT,
                parent_card_id=scene.id, **fields)
    db.add(shot)
    db.commit()
    return sb, shot


class TestCardConfigAPI:
    def test_save_and_clear_config(self, client, auth_headers, db, test_user):
        sb, shot = make_shot(db, test_user, camera_direction="WIDE")
        url = f"/api/storyboards/{sb.id}/cards/{shot.id}"

        response = client.put(url, headers=auth_headers,
                              json={"placeholder_config": {"framing": "close_up", "people": 2}})
        assert response.status_code == status.HTTP_200_OK
        saved = response.json()["placeholder_config"]
        assert saved["framing"] == "close_up"
        assert saved["people"] == 2
        assert saved["background"] == "interior"  # filled in with defaults

        # Other updates leave the config alone
        response = client.put(url, headers=auth_headers, json={"title": "Renamed"})
        assert response.json()["placeholder_config"]["framing"] == "close_up"

        # An explicit null goes back to the camera direction picture
        response = client.put(url, headers=auth_headers, json={"placeholder_config": None})
        assert response.json()["placeholder_config"] is None
        db.refresh(shot)
        assert shot.placeholder_config is None

    def test_keeps_the_layers_set_in_the_layer_editor(self, client, auth_headers, db, test_user):
        """Issue 378: the page draws the layers; the server keeps them as sent, without empty keys."""
        sb, shot = make_shot(db, test_user, camera_direction="TALKING HEAD")
        url = f"/api/storyboards/{sb.id}/cards/{shot.id}"
        layers = [
            {"slot": "setting", "art": "bench"},
            {"slot": "subject", "art": "presenter", "framing": "close", "side": "right", "x": 210, "scale": 1.05, "hidden": True},
            {"slot": "props", "art": "servo", "size": "small", "side": "left", "x": 70, "y": 150, "scale": 0.42},
            {"slot": "text", "art": "lower_third", "text": "Replacing the wire", "from_title": True},
        ]
        response = client.put(url, headers=auth_headers,
                              json={"placeholder_config": {"people": 0, "label": "Replacing the wire", "layers": layers}})
        assert response.status_code == status.HTTP_200_OK
        saved = response.json()["placeholder_config"]
        assert saved["layers"] == layers
        assert saved["people"] == 0

        # The list of cards carries them too, and the Final Cut still is still drawn from the settings
        listed = client.get(f"/api/storyboards/{sb.id}/cards", headers=auth_headers).json()
        assert layers in [(card.get("placeholder_config") or {}).get("layers") for card in listed["cards"]]
        image = client.get(f"{url}/thumbnail", headers=auth_headers)
        assert image.status_code == status.HTTP_200_OK
        assert image.content[:8] == b"\x89PNG\r\n\x1a\n"

        # A thumbnail without layers is stored as before, with no layers key
        response = client.put(url, headers=auth_headers, json={"placeholder_config": {"framing": "wide"}})
        assert response.json()["placeholder_config"].get("layers") is None
        db.refresh(shot)
        assert "layers" not in shot.placeholder_config

    @pytest.mark.parametrize("layer", [
        {"slot": "sky", "art": "bench"},
        {"slot": "props", "art": "<script>"},
        {"slot": "props"},
        {"slot": "text", "art": "lower_third", "text": "x" * 61},
        {"slot": "subject", "art": "presenter", "count": 9},
        {"slot": "subject", "art": "presenter", "scale": 0},
    ])
    def test_rejects_a_bad_layer(self, client, auth_headers, db, test_user, layer):
        sb, shot = make_shot(db, test_user)
        response = client.put(f"/api/storyboards/{sb.id}/cards/{shot.id}", headers=auth_headers,
                              json={"placeholder_config": {"layers": [layer]}})
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_ENTITY

    def test_rejects_too_many_layers(self, client, auth_headers, db, test_user):
        sb, shot = make_shot(db, test_user)
        response = client.put(f"/api/storyboards/{sb.id}/cards/{shot.id}", headers=auth_headers,
                              json={"placeholder_config": {"layers": [{"slot": "props", "art": "servo"}] * 13}})
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_ENTITY

    def test_rejects_bad_config(self, client, auth_headers, db, test_user):
        sb, shot = make_shot(db, test_user)
        response = client.put(f"/api/storyboards/{sb.id}/cards/{shot.id}", headers=auth_headers,
                              json={"placeholder_config": {"angle": "dutch"}})
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    def test_create_with_config(self, client, auth_headers, db, test_user):
        sb, shot = make_shot(db, test_user)
        response = client.post(f"/api/storyboards/{sb.id}/cards", headers=auth_headers, json={
            "title": "New shot", "card_type": "shot", "parent_card_id": shot.parent_card_id,
            "placeholder_config": {"orientation": "portrait"},
        })
        assert response.status_code == status.HTTP_201_CREATED
        assert response.json()["placeholder_config"]["orientation"] == "portrait"

    def test_hierarchy_includes_config(self, client, auth_headers, db, test_user):
        sb, shot = make_shot(db, test_user, placeholder_config=PlaceholderConfig(sky=True).model_dump())
        data = client.get(f"/api/storyboards/{sb.id}/cards/hierarchy", headers=auth_headers).json()
        shots = [s for scene in data["scenes"] for s in scene["shots"]]
        assert shots[0]["placeholder_config"]["sky"] is True

    def test_thumbnail(self, client, auth_headers, db, test_user):
        sb, shot = make_shot(db, test_user,
                             placeholder_config=PlaceholderConfig(orientation="square").model_dump())
        response = client.get(f"/api/storyboards/{sb.id}/cards/{shot.id}/thumbnail", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        assert open_png(response.content).size == SIZES["square"]

    def test_thumbnail_needs_access(self, client, auth_headers, premium_auth_headers, db, test_user):
        sb, shot = make_shot(db, test_user)
        url = f"/api/storyboards/{sb.id}/cards/{shot.id}/thumbnail"
        assert client.get(url).status_code == status.HTTP_401_UNAUTHORIZED
        assert client.get(url, headers=premium_auth_headers).status_code in (403, 404)
        assert client.get(f"/api/storyboards/{sb.id}/cards/99999/thumbnail",
                          headers=auth_headers).status_code == 404

    def test_export_uses_config(self, client, auth_headers, db, test_user):
        sb, shot = make_shot(db, test_user,
                             placeholder_config=PlaceholderConfig(orientation="portrait").model_dump())
        response = client.get(f"/api/export/storyboards/{sb.id}/fcpxml", headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK
        archive = zipfile.ZipFile(io.BytesIO(response.content))
        sizes = {Image.open(io.BytesIO(archive.read(n))).size
                 for n in archive.namelist() if n.endswith(".png")}
        assert SIZES["portrait"] in sizes
