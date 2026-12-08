"""
Generate app/static/css/tokens.css from app/static/design/tokens.json.

tokens.json is FilmColab's copy of the design system's tokens. tokens.css is
generated from it and must never be edited by hand:

    python scripts/build_tokens.py           write tokens.css
    python scripts/build_tokens.py --check   fail if tokens.css is out of date
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOKENS_JSON = ROOT / "app" / "static" / "design" / "tokens.json"
TOKENS_CSS = ROOT / "app" / "static" / "css" / "tokens.css"
PREFIX = "--fc"
HEAD = "/* FilmColab — generated from design/tokens.json by scripts/build_tokens.py. Do not edit by hand. */\n"


def load_tokens(path: Path = TOKENS_JSON) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def theme_ids(tokens: dict) -> list:
    return [theme["id"] for theme in tokens["color"]["themes"]]


def value_for(value, theme: str, first: str) -> str:
    """A token's value in a theme. A plain value holds for every theme."""
    if not isinstance(value, dict):
        return str(value)
    return value.get(theme, value[first])


def rgb_triplet(value: str):
    """'#7c3aed' as '124, 58, 237', for Bootstrap's rgba(var(--bs-*-rgb), a); None unless #rrggbb."""
    if len(value) != 7 or not value.startswith("#"):
        return None
    return ", ".join(str(int(value[i:i + 2], 16)) for i in (1, 3, 5))


def comment(usage) -> str:
    return f"  /* {usage.replace('*/', '* /')} */\n" if usage else ""


def root_block(tokens: dict) -> str:
    """Fonts, spacing, radius and type: the same in every theme."""
    families = tokens["type"]["families"]
    out = ":root {\n"
    for name, stack in families.items():
        out += f"  {PREFIX}-font-{name}: {stack};\n"
    for family in ("spacing", "radius", "layer"):
        for token in tokens.get(family, {}).get("tokens", []):
            out += comment(token.get("usage"))
            out += f"  {PREFIX}-{token['name']}: {token['value']};\n"
    for group in tokens["type"]["groups"]:
        for style in group["styles"]:
            name = f"{PREFIX}-type-{style['name']}"
            out += comment(style.get("usage"))
            out += f"  {name}-size: {style['fontSize']};\n"
            out += f"  {name}-line: {style['lineHeight']};\n"
            out += f"  {name}-weight: {style['fontWeight']};\n"
    return out + "}\n"


def theme_block(tokens: dict, selector: str, theme: str) -> str:
    """Colours and shadows for one theme. Usage notes are written once, on the first."""
    first = theme_ids(tokens)[0]
    scheme = "dark" if theme == "dark" else "light"
    out = f"{selector} {{\n  color-scheme: {scheme};\n"
    for token in tokens["color"]["tokens"]:
        if theme == first:
            out += comment(token.get("usage"))
        value = value_for(token["value"], theme, first)
        out += f"  {PREFIX}-color-{token['name']}: {value};\n"
        if rgb_triplet(value):
            out += f"  {PREFIX}-rgb-{token['name']}: {rgb_triplet(value)};\n"
    for token in tokens["shadow"]["tokens"]:
        if theme == first:
            out += comment(token.get("usage"))
        out += f"  {PREFIX}-{token['name']}: {value_for(token['value'], theme, first)};\n"
    return out + "}\n"


def type_classes(tokens: dict) -> str:
    out = ""
    for group in tokens["type"]["groups"]:
        for style in group["styles"]:
            name = f"{PREFIX}-type-{style['name']}"
            out += (
                f".fc-type-{style['name']} {{ font-family: var({PREFIX}-font-{group['family']}); "
                f"font-size: var({name}-size); line-height: var({name}-line); "
                f"font-weight: var({name}-weight); }}\n"
            )
    return out


def build_css(tokens: dict) -> str:
    themes = theme_ids(tokens)
    css = HEAD + root_block(tokens)
    css += theme_block(tokens, f':root, [data-theme="{themes[0]}"]', themes[0])
    for theme in themes[1:]:
        css += theme_block(tokens, f'[data-theme="{theme}"]', theme)
    return css + type_classes(tokens)


def main(argv: list) -> int:
    css = build_css(load_tokens())
    if "--check" in argv:
        if not TOKENS_CSS.exists() or TOKENS_CSS.read_text(encoding="utf-8") != css:
            sys.stderr.write("tokens.css is out of date: run `python scripts/build_tokens.py`.\n")
            return 1
        sys.stdout.write("tokens.css is up to date.\n")
        return 0
    TOKENS_CSS.write_text(css, encoding="utf-8")
    sys.stdout.write(f"Wrote {TOKENS_CSS}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
