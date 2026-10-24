"""
Tests for the cache-busting version on static asset URLs: it must change
whenever a static file changes, so browsers fetch updated scripts.
"""
import os

from app.api.web import static_asset_version
from config.settings import settings


def make_static(tmp_path):
    (tmp_path / "js").mkdir()
    script = tmp_path / "js" / "app.js"
    script.write_text("console.log('v1');")
    return script


def test_starts_with_the_app_version(tmp_path):
    make_static(tmp_path)
    assert static_asset_version(tmp_path).startswith(f"{settings.APP_VERSION}-")


def test_is_stable_while_files_are_unchanged(tmp_path):
    make_static(tmp_path)
    assert static_asset_version(tmp_path) == static_asset_version(tmp_path)


def test_changes_when_a_file_changes(tmp_path):
    script = make_static(tmp_path)
    before = static_asset_version(tmp_path)
    script.write_text("console.log('version two');")
    stat = script.stat()
    os.utime(script, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
    assert static_asset_version(tmp_path) != before


def test_changes_when_a_file_is_added(tmp_path):
    make_static(tmp_path)
    before = static_asset_version(tmp_path)
    (tmp_path / "js" / "new.js").write_text("")
    assert static_asset_version(tmp_path) != before
