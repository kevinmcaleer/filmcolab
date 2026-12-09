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
    names = [t["name"] for family in ("color", "spacing", "radius", "shadow", "layer") for t in tokens[family]["tokens"]]
    assert len(names) == len(set(names))


def test_every_token_has_a_usage_note():
    tokens = build_tokens.load_tokens()
    for family in ("color", "spacing", "radius", "shadow", "layer"):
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


def test_rgb_triplets_for_opaque_hex_only():
    assert build_tokens.rgb_triplet("#7c3aed") == "124, 58, 237"
    assert build_tokens.rgb_triplet("#14161a73") is None
    assert build_tokens.rgb_triplet("rgb(0, 0, 0)") is None
    css = build_tokens.build_css(build_tokens.load_tokens())
    assert "--fc-rgb-accent: 124, 58, 237;" in css
    assert "--fc-rgb-scrim" not in css


def test_base_loads_the_theme_after_tokens_and_before_page_styles():
    base = (build_tokens.ROOT / "app" / "templates" / "base.html").read_text(encoding="utf-8")
    assert base.index("bootstrap.min.css") < base.index("/css/tokens.css") < base.index("/css/theme.css")
    assert base.index("/css/theme.css") < base.index("/css/style.css")


def test_cdn_scripts_and_styles_are_pinned_to_a_version():
    templates = build_tokens.ROOT / "app" / "templates"
    for path in templates.rglob("*.html"):
        for url in re.findall(r"https://cdn\.jsdelivr\.net/npm/[^\"' ]+", path.read_text(encoding="utf-8")):
            package = url.split("/npm/")[1].split("/")[0]
            assert re.search(r"@\d+\.\d+\.\d+$", package), f"{path.name}: {url} is not pinned"


def test_old_css_variables_are_gone():
    static = build_tokens.ROOT / "app" / "static"
    old = re.compile(r"--(card-border|card-bg|primary-color|secondary-color|success-color|danger-color)\b")
    for path in list(static.rglob("*.css")) + list(static.rglob("*.js")):
        assert not old.search(path.read_text(encoding="utf-8")), f"{path.name} still uses an old variable"
