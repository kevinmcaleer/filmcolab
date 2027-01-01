"""
The design system's rules, enforced.

- Colours come from the tokens: no literal colour in a stylesheet, no inline
  style in a template. Files written before the design system are listed in
  the allowances below with the number they still hold; the number may only
  go down, and a file leaves the list when it reaches zero (epic #194).
- Text pairs hold 4.5:1 in every theme.
"""
import colorsys
import json
import re

import pytest

from scripts import build_tokens

STATIC = build_tokens.ROOT / "app" / "static"
TEMPLATES = build_tokens.ROOT / "app" / "templates"

LITERAL_COLOUR = re.compile(
    r"#[0-9a-fA-F]{3,8}\b"
    r"|\b(?:rgb|rgba|hsl|hsla)\(\s*[\d.]"
    r"|:\s*(?:white|black)\b"
)
INLINE_STYLE = re.compile(r"\bstyle\s*=\s*[\"']")

# Literal colours still in each stylesheet. Lower these as files move onto the tokens.
COLOUR_ALLOWANCE = {}

# Inline style attributes still in each template. The email is sent as one
# self-contained file, so its styles stay inline.
INLINE_STYLE_ALLOWANCE = {}
INLINE_STYLE_EXEMPT = {"email/verification.html", "email/review_link.html"}

# Text on its ground, as the tokens' usage notes pair them.
TEXT_PAIRS = (
    [(text, ground) for text in ("ink", "muted") for ground in ("bar", "rail", "stage", "hover")]
    + [("accent", "bar"), ("accent", "rail"), ("accent", "accent-soft"), ("on-accent", "accent")]
    + [("danger", "bar"), ("danger", "rail"), ("bar", "danger")]
    + [("warn", "bar"), ("warn-ink", "warn-soft")]
    + [("ok", "bar"), ("ok", "rail"), ("bar", "ok")]
    + [("on-scene", f"scene-{n}") for n in range(1, 9)]
    + [(f"script-{name}", ground)
       for name in ("scene", "shot", "shot-title", "character", "parenthetical", "comment", "separator", "error")
       for ground in ("bar", "accent-soft")]
    + [("ink", "script-selection")]
    + [("playhead", "bar")]
    + [(f"prompter-{name}", "prompter-bg") for name in ("ink", "muted", "character", "scene")]
)


def strip_comments(css: str) -> str:
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


def literal_colours(path) -> int:
    return len(LITERAL_COLOUR.findall(strip_comments(path.read_text(encoding="utf-8"))))


def stylesheets():
    return sorted(p for p in (STATIC / "css").glob("*.css") if p.name != "tokens.css")


def templates():
    return sorted(TEMPLATES.rglob("*.html"))


def luminance(colour: str) -> float:
    channels = [int(colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def contrast(first: str, second: str) -> float:
    lighter, darker = sorted((luminance(first), luminance(second)), reverse=True)
    return (lighter + 0.05) / (darker + 0.05)


@pytest.mark.parametrize("path", stylesheets(), ids=lambda p: p.name)
def test_stylesheets_take_colours_from_tokens(path):
    allowed = COLOUR_ALLOWANCE.get(path.name, 0)
    found = literal_colours(path)
    assert found <= allowed, (
        f"{path.name} has {found} literal colours (allowed {allowed}): use var(--fc-color-...)"
    )


@pytest.mark.parametrize("name", sorted(COLOUR_ALLOWANCE))
def test_colour_allowances_only_shrink(name):
    found = literal_colours(STATIC / "css" / name)
    assert found == COLOUR_ALLOWANCE[name], (
        f"{name} now has {found} literal colours: lower its allowance to match"
        + (" and take it off the list" if found == 0 else "")
    )


@pytest.mark.parametrize("path", templates(), ids=lambda p: str(p.relative_to(TEMPLATES)))
def test_templates_have_no_inline_styles(path):
    name = str(path.relative_to(TEMPLATES))
    if name in INLINE_STYLE_EXEMPT:
        return
    allowed = INLINE_STYLE_ALLOWANCE.get(name, 0)
    found = len(INLINE_STYLE.findall(path.read_text(encoding="utf-8")))
    assert found <= allowed, f"{name} has {found} inline styles (allowed {allowed}): use a class"


@pytest.mark.parametrize("name", sorted(INLINE_STYLE_ALLOWANCE))
def test_inline_style_allowances_only_shrink(name):
    found = len(INLINE_STYLE.findall((TEMPLATES / name).read_text(encoding="utf-8")))
    assert found == INLINE_STYLE_ALLOWANCE[name], (
        f"{name} now has {found} inline styles: lower its allowance to match"
    )


SCALE_VALUE = re.compile(r"(?<![-\w])(font-size|border-radius|box-shadow|font-family)\s*:\s*([^;}]+)")
# Values that are not a size from a scale: resets, circles, the teleprompter's
# reading size (the reader sets it), its serif reading face (#191), and 16px
# fields on phones, which stops the browser zooming the page.
SCALE_EXEMPT = {
    "0", "50%", "none", "inherit", "16px",
    "calc(var(--font-size) * 1px)",
    "'Times New Roman', Times, Georgia, serif",
}


def off_scale_values(css: str) -> list:
    found = []
    for prop, value in SCALE_VALUE.findall(strip_comments(css)):
        value = value.strip()
        parts = [part for part in re.split(r"\s+(?![^(]*\))", value) if part]
        if prop == "font-size" and re.fullmatch(r"[\d.]+em", value):
            continue  # relative to its parent's size, such as the teleprompter's reading size
        if value in SCALE_EXEMPT or all(p in SCALE_EXEMPT or "var(--" in p for p in parts):
            continue
        if prop == "box-shadow" and "var(--fc-" in value:
            continue
        found.append(f"{prop}: {value}")
    return found


@pytest.mark.parametrize("path", stylesheets(), ids=lambda p: p.name)
def test_sizes_radii_shadows_and_fonts_come_from_the_scales(path):
    found = off_scale_values(path.read_text(encoding="utf-8"))
    assert found == [], f"{path.name}: use the tokens' scales for {found}"


def test_off_scale_pattern():
    css = "a{font-size:0.9rem;border-radius:var(--fc-radius-md) var(--fc-radius-md) 0 0;box-shadow:none}"
    assert off_scale_values(css) == ["font-size: 0.9rem"]
    assert off_scale_values("a{font-size:0.8em}") == []
    assert off_scale_values("a{box-shadow:0 1px 3px rgba(0,0,0,.2)}") == ["box-shadow: 0 1px 3px rgba(0,0,0,.2)"]
    assert off_scale_values("a{box-shadow:inset 0 -2px 0 var(--fc-color-warn)}") == []


def test_literal_colour_pattern():
    assert LITERAL_COLOUR.findall("a{color:#fff;background:rgba(0, 0, 0, .5);border-color: white}") != []
    assert len(LITERAL_COLOUR.findall("a{color:#fff;background:rgba(0, 0, 0, .5);border-color: white}")) == 3
    assert LITERAL_COLOUR.findall("a{color:var(--fc-color-ink);background:rgba(var(--bs-primary-rgb), .5)}") == []
    assert strip_comments("/* #fff */a{}") == "a{}"


def test_contrast_maths():
    assert round(contrast("#000000", "#ffffff"), 1) == 21.0
    assert contrast("#777777", "#777777") == 1.0


@pytest.mark.parametrize("theme", build_tokens.theme_ids(build_tokens.load_tokens()))
@pytest.mark.parametrize("text,ground", TEXT_PAIRS)
def test_text_pairs_hold_contrast(theme, text, ground):
    tokens = build_tokens.load_tokens()
    first = build_tokens.theme_ids(tokens)[0]
    values = {t["name"]: build_tokens.value_for(t["value"], theme, first) for t in tokens["color"]["tokens"]}
    ratio = contrast(values[text], values[ground])
    assert ratio >= 4.5, f"{text} on {ground} is {ratio:.2f}:1 in {theme}: fix the token in the design system"


# --- Buttons (#182) ---------------------------------------------------------

RETIRED_BUTTON = re.compile(
    r"\bbtn-(?:outline-)?(?:secondary|success|warning|info|dark)\b|\bbtn-outline-(?:primary|light)\b|\bbtn-(?:sm|lg)\b"
)
ICON_ONLY = re.compile(r"<(button|a)\b([^>]*)>\s*<i class=\"bi[^\"]*\"[^>]*></i>\s*</\1>")
BUTTON_RULES_EXEMPT = set()


def markup_files():
    files = templates() + sorted((STATIC / "js").glob("*.js"))
    return [p for p in files if p.name not in BUTTON_RULES_EXEMPT and "email" not in p.parts]


@pytest.mark.parametrize("path", markup_files(), ids=lambda p: p.name)
def test_only_the_four_button_kinds_and_one_size(path):
    found = RETIRED_BUTTON.findall(path.read_text(encoding="utf-8"))
    assert found == [], f"{path.name}: use btn-primary, btn-light, btn-danger, btn-outline-danger or btn-link, at one size"


@pytest.mark.parametrize("path", markup_files(), ids=lambda p: p.name)
def test_icon_only_buttons_have_a_name(path):
    unnamed = [m.group(2).strip() for m in ICON_ONLY.finditer(path.read_text(encoding="utf-8"))
               if "aria-label" not in m.group(2)]
    assert unnamed == [], f"{path.name}: icon-only buttons need an aria-label: {unnamed}"


def test_project_page_fills_the_window_under_the_one_bar():
    base = (TEMPLATES / "base.html").read_text(encoding="utf-8")
    assert "{% block bar_context %}" in base and "{% block bar_tools %}" in base
    css = (STATIC / "css" / "storyboard.css").read_text(encoding="utf-8")
    assert "calc(100vh" not in css, "panes flex to fill the window; no magic-number heights"
    detail = (TEMPLATES / "storyboard_detail.html").read_text(encoding="utf-8")
    assert "<h6" not in detail[:detail.index('id="cardEditorModal"')], "pane heads are panel-title h2s"
    assert "Script editor" not in detail and "Markdown Editor" not in detail


def test_storyboard_page_has_one_primary_in_its_header_and_panes():
    html = (TEMPLATES / "storyboard_detail.html").read_text(encoding="utf-8")
    top = html[:html.index('id="cards-empty"')]
    assert top.count("btn-primary") == 1  # Add scene


# --- App shell and naming (#183) ------------------------------------------

def page_text(path):
    """A template's visible text: no scripts, tags or Jinja."""
    html = path.read_text(encoding="utf-8")
    html = re.sub(r"<script\b.*?</script>|<kbd>.*?</kbd>", " ", html, flags=re.S)
    html = re.sub(r"<!--.*?-->|{#.*?#}|{%.*?%}|{{.*?}}", " ", html, flags=re.S)
    return re.sub(r"<[^>]+>", " ", html)


def test_shell_has_landmarks_and_a_skip_link():
    html = (TEMPLATES / "base.html").read_text(encoding="utf-8")
    assert html.index('class="skip-link" href="#main"') < html.index("<header")
    for landmark in ('<header class="navbar navbar-expand app-bar">', '<nav aria-label="Main">',
                     '<main class="container-fluid my-4" id="main"', "<footer"):
        assert landmark in html
    assert "navbar-toggler" not in html  # the bar has few enough items to never collapse
    assert "bg-primary" not in html


def test_whats_new_is_reachable_where_the_footer_is_hidden():
    html = (TEMPLATES / "base.html").read_text(encoding="utf-8")
    assert 'id="whats-new-menu-link"' in html
    script = (STATIC / "js" / "whats_new.js").read_text(encoding="utf-8")
    assert "whats-new-menu-link" in script
    css = (STATIC / "css" / "theme.css").read_text(encoding="utf-8")
    assert ".app-workspace .app-footer" in css
    detail = (TEMPLATES / "storyboard_detail.html").read_text(encoding="utf-8")
    assert 'class="app-workspace"' in detail


@pytest.mark.parametrize("path", sorted(p for p in TEMPLATES.rglob("*.html")), ids=lambda p: p.name)
def test_pages_use_one_product_name_and_say_project(path):
    raw = path.read_text(encoding="utf-8")
    assert "FilmColab.net" not in raw and "MarkdownFilm" not in raw
    text = page_text(path)
    assert not re.search(r"\bstoryboards\b", text, flags=re.I), (
        f"{path.name}: a piece of work is a project; Storyboard is the name of the shots pane"
    )


@pytest.mark.parametrize("name", ["storyboards.js", "storyboard_detail.js", "app.js", "project_actions.js",
                                  "project_folders.js", "teleprompter.js"])
def test_messages_say_project(name):
    script = (STATIC / "js" / name).read_text(encoding="utf-8")
    messages = re.findall(r"show(?:FlashMessage|Toast|Alert)\(\s*([`'\"])(.*?)\1", script, flags=re.S)
    wrong = [m[1] for m in messages if re.search(r"storyboard", m[1], flags=re.I)]
    assert wrong == [], f"{name}: say project in messages: {wrong}"


# --- Themes (#181) ----------------------------------------------------------

def test_theme_is_set_before_the_stylesheets_load():
    html = (TEMPLATES / "base.html").read_text(encoding="utf-8")
    assert html.index("/js/theme.js") < html.index("bootstrap.min.css")
    head = html[:html.index("</head>")]
    script = re.search(r"<script[^>]*theme\.js[^>]*>", head).group(0)
    assert "defer" not in script and "async" not in script


def test_account_menu_offers_light_dark_and_system():
    html = (TEMPLATES / "base.html").read_text(encoding="utf-8")
    assert re.findall(r'data-theme-choice="(\w+)"', html) == ["light", "dark", "system"]


def test_teleprompter_is_always_dark():
    html = (TEMPLATES / "teleprompter.html").read_text(encoding="utf-8")
    assert "theme.js" not in html
    assert '<html lang="en" data-theme="dark" data-bs-theme="dark">' in html
    css = (STATIC / "css" / "teleprompter.css").read_text(encoding="utf-8")
    assert "background: var(--fc-color-prompter-bg)" in css


def test_teleprompter_has_one_bar_of_app_buttons_and_no_inline_handlers():
    html = (TEMPLATES / "teleprompter.html").read_text(encoding="utf-8")
    assert not re.search(r"\son[a-z]+=", html)
    assert "btn-control" not in html and "shortcuts-hint" not in html
    assert html.count("btn-primary") == 1
    for toggle in ("btn-mirror", "btn-mirror-displays", "btn-display-mirror"):
        assert re.search(rf'id="{toggle}" aria-pressed="(true|false)"', html)
    # Tooltips name the key
    for tip in ("Play (Space)", "Mirror this screen (M)", "Fullscreen (F)", "Exit (Esc)"):
        assert f'title="{tip}"' in html


# --- Dialogs (#184) ---------------------------------------------------------

BROWSER_BOX = re.compile(r"(?:^|[^.\w])(alert|confirm|prompt)\(")


@pytest.mark.parametrize(
    "path",
    sorted([*(STATIC / "js").glob("*.js"), *TEMPLATES.rglob("*.html")]),
    ids=lambda p: p.name,
)
def test_no_browser_alert_confirm_or_prompt(path):
    found = [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if BROWSER_BOX.search(line)]
    assert found == [], f"{path.name}: use askConfirm, askText or showUndoToast (dialogs.js): {found}"


def test_every_page_loads_the_dialogs():
    html = (TEMPLATES / "base.html").read_text(encoding="utf-8")
    assert html.index("/js/app.js") < html.index("/js/dialogs.js")


# --- Writing UI text (#185) --------------------------------------------------

FLASH_CALL = re.compile(r"showFlashMessage\(\s*(.+?),\s*'(?:success|info|warning|danger)'\)", re.S)
BANNED_WORDS = re.compile(r"successfully|\bFailed to\b|\bPlease\b|Oops|\.\.\.|\(s\)|!(?=['\"`\s]|$)")
TITLE_CASE = re.compile(r"\b[A-Z][a-z]+ [A-Z][a-z]+")
# Names, and script syntax shown as an example
PROPER = re.compile(r"Final Cut Pro|FilmColab|Raspberry Pi|OpenRouter|Stanley|Power Tools|Puddle|[!#@/]+ ?[A-Z][A-Z .\-]+")


def script_files():
    return sorted((STATIC / "js").glob("*.js")) + sorted(
        p for p in TEMPLATES.rglob("*.html") if "email" not in p.parts
    )


@pytest.mark.parametrize("path", script_files(), ids=lambda p: p.name)
def test_toasts_follow_the_writing_rules(path):
    messages = [m.group(1) for m in FLASH_CALL.finditer(path.read_text(encoding="utf-8"))]
    wrong = [m for m in messages if BANNED_WORDS.search(m)]
    assert wrong == [], f"{path.name}: see Writing UI text in claude.md: {wrong}"


@pytest.mark.parametrize(
    "path", sorted(p for p in TEMPLATES.rglob("*.html") if "email" not in p.parts), ids=lambda p: p.name
)
def test_page_text_is_sentence_case_and_plain(path):
    text = PROPER.sub(" ", page_text(path))
    lines = [" ".join(line.split()) for line in text.splitlines()]
    wrong = [line for line in lines if TITLE_CASE.search(line) or BANNED_WORDS.search(line)]
    assert wrong == [], f"{path.name}: see Writing UI text in claude.md: {wrong}"


def test_toasts_are_plain_text_and_errors_stay():
    script = (STATIC / "js" / "app.js").read_text(encoding="utf-8")
    body = script[script.index("function showFlashMessage"):script.index("// API request wrapper")]
    assert "innerHTML" not in body
    assert "if (type !== 'danger')" in body


# --- Script colours (#188) --------------------------------------------------

def test_script_highlight_reads_only_script_tokens():
    css = strip_comments((STATIC / "css" / "storyboard.css").read_text(encoding="utf-8"))
    rules = re.findall(r"\.hl-([a-z-]+)\s*\{([^}]*)\}", css)
    names = {name for name, _ in rules}
    assert {"scene", "shot", "shot-title", "character", "parenthetical", "comment", "separator", "error"} <= names
    for name, body in rules:
        for colour in re.findall(r"var\(--fc-color-([a-z0-9-]+)\)", body):
            assert colour.startswith("script-") or (name, colour) == ("content", "ink"), f".hl-{name} uses {colour}"
    # Structure reads without colour
    assert re.search(r"\.hl-scene\s*\{[^}]*font-weight:\s*600", css)
    assert "#markdown-editor::selection" in css


def test_selection_stands_apart_from_the_playhead_row():
    # Selected text was hard to see on the purple playhead row: the selection
    # is another hue, beats CodeMirror's own lavender, and sits above the row
    tokens = build_tokens.load_tokens()
    first = build_tokens.theme_ids(tokens)[0]
    for theme in build_tokens.theme_ids(tokens):
        values = {t["name"]: build_tokens.value_for(t["value"], theme, first) for t in tokens["color"]["tokens"]}
        hues = [colorsys.rgb_to_hsv(*(int(values[n][i:i + 2], 16) / 255 for i in (1, 3, 5)))[0] * 360
                for n in ("script-selection", "accent-soft")]
        gap = abs(hues[0] - hues[1]) % 360
        assert min(gap, 360 - gap) >= 40, f"selection and playhead row hues too close in {theme}"
    cm = strip_comments((STATIC / "css" / "script_editor_cm.css").read_text(encoding="utf-8"))
    assert ".cm-editor.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground" in cm
    assert re.search(r"\.cm-scroller > \.editor-teleprompter-line\s*\{[^}]*z-index:\s*-3", cm)


ACCOUNT_PAGES = ["login.html", "register.html", "verify_email.html", "profile.html", "billing.html"]


@pytest.mark.parametrize("name", ACCOUNT_PAGES)
def test_account_pages_share_the_page_pattern(name):
    html = (TEMPLATES / name).read_text(encoding="utf-8")
    assert 'class="app-page"' in html, f"{name}: a page sits on stage"
    assert re.search(r'<div class="page[ "]', html), f"{name}: wrap the content in .page"
    assert '<h1 class="page-title"' in html
    assert "<style" not in html and not INLINE_STYLE.search(html)
    # Status is said in words, and one look means no cards, badges or drop shadows
    assert not re.search(r'class="(?:[^"]* )?(card|badge|shadow)[ "]', html)


def test_verification_email_takes_its_colours_from_the_light_tokens():
    from app.services.email import email_theme

    theme = email_theme()
    tokens = json.loads((STATIC / "design" / "tokens.json").read_text(encoding="utf-8"))
    light = {t["name"]: t["value"]["light"] for t in tokens["color"]["tokens"]}
    assert theme["color"]["accent"] == light["accent"]
    assert theme["color"]["on_accent"] == light["on-accent"]
    assert '"' not in theme["font"]

    source = (TEMPLATES / "email" / "verification.html").read_text(encoding="utf-8")
    assert "<style" not in source
    assert not LITERAL_COLOUR.search(source), "the email's colours are token values passed in"
    used = set(re.findall(r"\{\{ color\.(\w+) \}\}", source))
    assert used and used <= set(theme["color"])


def test_verification_email_renders_with_the_app_colours():
    from jinja2 import Environment, FileSystemLoader

    from app.services.email import email_theme

    theme = email_theme()
    html = Environment(loader=FileSystemLoader(TEMPLATES / "email"), autoescape=True).get_template(
        "verification.html"
    ).render(username="kev", verification_url="https://example.com/verify-email?token=abc&x=1",
             app_name="FilmColab", expire_days=7, **theme)
    assert f"background-color: {theme['color']['accent']}" in html
    assert f"background-color: {theme['color']['stage']}" in html
    assert 'href="https://example.com/verify-email?token=abc&amp;x=1"' in html
    assert "The link works for 7 days." in html
    assert "{{" not in html and "color." not in html


# --- Accessibility (#192) -----------------------------------------------------

def test_one_focus_ring_and_one_reduced_motion_rule():
    css = strip_comments((STATIC / "css" / "theme.css").read_text(encoding="utf-8"))
    ring = re.search(r":focus-visible\s*\{([^}]*)\}", css).group(1)
    assert "outline: 2px solid var(--fc-color-accent)" in ring and "outline-offset: 1px" in ring
    reduced = css[css.index("@media (prefers-reduced-motion: reduce)"):]
    for rule in ("animation-duration", "transition-duration", "scroll-behavior: auto"):
        assert rule in reduced[:400]


@pytest.mark.parametrize("path", sorted((STATIC / "css").glob("*.css")), ids=lambda p: p.name)
def test_no_stylesheet_removes_the_focus_ring(path):
    css = strip_comments(path.read_text(encoding="utf-8"))
    for selectors, body in re.findall(r"([^{}]+)\{([^}]*)\}", css):
        if ":focus" in selectors and re.search(r"outline\s*:\s*(none|0)\b", body):
            assert "border-color" in body or "box-shadow" in body, (
                f"{path.name}: {selectors.strip()} removes the focus ring and shows nothing in its place"
            )


@pytest.mark.parametrize("path", templates(), ids=lambda p: str(p.relative_to(TEMPLATES)))
def test_close_buttons_have_a_name(path):
    for tag in re.findall(r"<button[^>]*\bbtn-close\b[^>]*>", path.read_text(encoding="utf-8")):
        assert "aria-label=" in tag, f"{path.name}: {tag}"


def test_editor_status_is_a_live_region():
    html = (TEMPLATES / "storyboard_detail.html").read_text(encoding="utf-8")
    assert re.search(r'class="status-bar-live" role="status"', html)
    assert re.search(r'id="ws-status"[^>]*role="status"', html)
    assert 'id="flash-messages" aria-live="polite"' in (TEMPLATES / "base.html").read_text(encoding="utf-8")


def test_project_instructions_point_at_the_design_system():
    rules = (build_tokens.ROOT / "claude.md").read_text()
    assert "## Building UI" in rules
    assert "https://claude.ai/artifact/BGseJhXsWUREnRejWW8aQM" in rules
    assert "/gallery" in rules
    assert rules.count("?\n") >= 6  # the six questions


def test_gallery_stylesheet_styles_no_component():
    css = re.sub(r"/\*.*?\*/", "", (STATIC / "css" / "gallery.css").read_text(), flags=re.S)
    selectors = re.findall(r"^([^{}@\n][^{}]*)\{", css, re.M)
    assert selectors
    for selector in selectors:
        for part in selector.split(","):
            assert part.strip().startswith(".gallery"), part


@pytest.mark.parametrize("path", sorted((STATIC / "js").glob("*.js")), ids=lambda p: p.name)
def test_scripts_show_and_hide_with_hidden_and_hold_no_colours(path):
    """Looks belong to classes; a script sets only what it has to work out"""
    source = path.read_text()
    assert ".style.display" not in source, "use the hidden attribute or a class"
    assert not LITERAL_COLOUR.search(re.sub(r"//.*", "", source)), "colours come from tokens, through a class"
