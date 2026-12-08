"""The design tokens: tokens.css is generated from tokens.json and kept in step."""
import re

from scripts import build_tokens


def test_tokens_css_is_up_to_date():
    css = build_tokens.build_css(build_tokens.load_tokens())
    assert build_tokens.TOKENS_CSS.read_text(encoding="utf-8") == css, (
        "tokens.css is out of date: run `python scripts/build_tokens.py`"
    )


def test_check_passes_when_up_to_date(capsys):
    assert build_tokens.main(["--check"]) == 0
    assert "up to date" in capsys.readouterr().out


def test_check_fails_when_stale(tmp_path, monkeypatch, capsys):
    stale = tmp_path / "tokens.css"
    stale.write_text("/* old */\n", encoding="utf-8")
    monkeypatch.setattr(build_tokens, "TOKENS_CSS", stale)
    assert build_tokens.main(["--check"]) == 1
    assert "out of date" in capsys.readouterr().err


def test_main_writes_the_file(tmp_path, monkeypatch):
    target = tmp_path / "tokens.css"
    monkeypatch.setattr(build_tokens, "TOKENS_CSS", target)
    assert build_tokens.main([]) == 0
    assert target.read_text(encoding="utf-8").startswith(build_tokens.HEAD)


def test_every_token_name_is_used_once():
    tokens = build_tokens.load_tokens()
    names = [t["name"] for family in ("color", "spacing", "radius", "shadow") for t in tokens[family]["tokens"]]
    assert len(names) == len(set(names))


def test_every_token_has_a_usage_note():
    tokens = build_tokens.load_tokens()
    for family in ("color", "spacing", "radius", "shadow"):
        for token in tokens[family]["tokens"]:
            assert token.get("usage"), f"{token['name']} has no usage note"


def test_each_theme_defines_every_colour():
    tokens = build_tokens.load_tokens()
    css = build_tokens.build_css(tokens)
    for theme in build_tokens.theme_ids(tokens):
        block = re.search(r'\[data-theme="%s"\] \{(.*?)\n\}' % theme, css, re.S).group(1)
        for token in tokens["color"]["tokens"]:
            assert f"--fc-color-{token['name']}:" in block


def test_plain_value_holds_for_every_theme():
    assert build_tokens.value_for("#fff", "dark", "light") == "#fff"
    assert build_tokens.value_for({"light": "#fff"}, "dark", "light") == "#fff"
    assert build_tokens.value_for({"light": "#fff", "dark": "#000"}, "dark", "light") == "#000"


def test_pages_load_tokens_before_other_styles():
    templates = build_tokens.ROOT / "app" / "templates"
    for name in ("base.html", "teleprompter.html"):
        html = (templates / name).read_text(encoding="utf-8")
        assert "/css/tokens.css" in html, f"{name} does not load tokens.css"
    base = (templates / "base.html").read_text(encoding="utf-8")
    assert base.index("/css/tokens.css") < base.index("/css/style.css")
