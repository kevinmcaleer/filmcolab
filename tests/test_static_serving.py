"""
The app's own files go out compressed and are kept by the browser while their
?v= URL stays the same (issue #472).
"""
import gzip

from app.services.static_serving import KEEP_FOREVER, compresses, has_version

SCRIPT = "/static/js/app.js"
GZIP = {"Accept-Encoding": "gzip"}


def test_a_versioned_file_is_kept_by_the_browser(client):
    response = client.get(f"{SCRIPT}?v=1.0-abc")
    assert response.status_code == 200
    assert response.headers["cache-control"] == KEEP_FOREVER


def test_a_file_without_a_version_is_checked_each_time(client):
    response = client.get(SCRIPT)
    assert response.status_code == 200
    assert "immutable" not in response.headers.get("cache-control", "")


def test_a_missing_file_is_not_kept(client):
    response = client.get("/static/js/not-there.js?v=1")
    assert response.status_code == 404
    assert "cache-control" not in response.headers


def test_scripts_are_compressed(client):
    plain = client.get(SCRIPT, headers={"Accept-Encoding": "identity"})
    packed = client.get(SCRIPT, headers=GZIP)
    assert packed.headers["content-encoding"] == "gzip"
    assert "content-encoding" not in plain.headers
    assert packed.text == plain.text
    assert int(packed.headers["content-length"]) < len(plain.content) / 2


def test_pages_are_compressed(client):
    response = client.get("/login", headers=GZIP)
    assert response.headers["content-encoding"] == "gzip"


def test_small_answers_are_left_alone(client):
    response = client.get("/api/health", headers=GZIP)
    assert "content-encoding" not in response.headers


def test_media_and_streams_are_not_compressed():
    assert compresses("/api/storyboards")
    assert compresses("/static/css/theme.css")
    assert not compresses("/api/cuts/4/media/proxy")
    assert not compresses("/mcp")
    assert not compresses("/static/img/favicon.ico")


def test_only_a_real_version_counts():
    assert has_version(b"v=1.0-abc")
    assert has_version(b"x=1&v=2")
    assert not has_version(b"")
    assert not has_version(b"v=")
    assert not has_version(b"rev=3")
