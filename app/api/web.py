"""
Web page routes for serving HTML templates.
"""
import hashlib
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

from config.settings import settings

STATIC_DIR = Path("app/static")


def static_asset_version(static_dir: Path = STATIC_DIR) -> str:
    """
    Cache-busting value for ?v= on static asset URLs.

    The app version alone stays the same across most code changes, so browsers
    kept running old scripts after an update. Adding a fingerprint of the static
    files' paths, sizes and modification times changes the URLs whenever any of
    them change.
    """
    fingerprint = hashlib.sha256()
    for path in sorted(p for p in static_dir.rglob("*") if p.is_file()):
        stat = path.stat()
        fingerprint.update(f"{path.relative_to(static_dir)}:{stat.st_size}:{stat.st_mtime_ns}\n".encode())
    return f"{settings.APP_VERSION}-{fingerprint.hexdigest()[:10]}"


router = APIRouter()
templates = Jinja2Templates(directory="app/templates")
templates.env.globals["app_version"] = static_asset_version()


@router.get("/favicon.ico", include_in_schema=False)
async def favicon():
    """The tab icon at the path browsers ask for when a page names none, such as a JSON response."""
    return FileResponse(STATIC_DIR / "img" / "favicon.ico", media_type="image/x-icon")


@router.get("/apple-touch-icon.png", include_in_schema=False)
async def apple_touch_icon():
    """The home screen icon at the path iOS asks for when a page names none."""
    return FileResponse(STATIC_DIR / "img" / "apple-touch-icon.png", media_type="image/png")


@router.get("/manifest.webmanifest", include_in_schema=False)
async def web_app_manifest():
    """The web app manifest that makes FilmColab installable as an app."""
    return FileResponse(STATIC_DIR / "manifest.webmanifest", media_type="application/manifest+json")


@router.get("/sw.js", include_in_schema=False)
async def service_worker():
    """
    The service worker, at the root so it covers every page.

    no-cache makes the browser check for a new worker on every visit, so a
    deploy reaches installed apps straight away.
    """
    return FileResponse(
        STATIC_DIR / "js" / "sw.js",
        media_type="text/javascript",
        headers={"Cache-Control": "no-cache"},
    )


@router.get("/offline", response_class=HTMLResponse, include_in_schema=False)
async def offline(request: Request):
    """What the installed app shows when there is no connection."""
    return templates.TemplateResponse(request, "offline.html", {})


@router.get("/", response_class=HTMLResponse)
async def index(request: Request):
    """Home page."""
    return templates.TemplateResponse(request, "index.html", {"user": None})


@router.get("/gallery", response_class=HTMLResponse)
async def gallery(request: Request):
    """Component gallery: every UI component on one page. Development only."""
    if not settings.DEBUG:
        raise HTTPException(status_code=404)
    return templates.TemplateResponse(request, "gallery.html", {"user": None})


@router.get("/login", response_class=HTMLResponse)
async def login(request: Request):
    """Login page."""
    return templates.TemplateResponse(request, "login.html", {"user": None})


@router.get("/register", response_class=HTMLResponse)
async def register(request: Request):
    """Registration page."""
    return templates.TemplateResponse(request, "register.html", {"user": None})


@router.get("/storyboards", response_class=HTMLResponse)
async def storyboards(request: Request):
    """Storyboards list page."""
    return templates.TemplateResponse(request, "storyboards.html", {"user": None})


@router.get("/storyboards/new", response_class=HTMLResponse)
async def new_storyboard(request: Request):
    """New storyboard page (shows modal on storyboards page)."""
    return templates.TemplateResponse(request, "storyboards.html", {"user": None})


@router.get("/storyboards/{storyboard_id}", response_class=HTMLResponse)
async def storyboard_detail(request: Request, storyboard_id: int):
    """Storyboard detail page with cards."""
    return templates.TemplateResponse(request, "storyboard_detail.html", {"user": None, "storyboard_id": storyboard_id, "stage_page": "project"})


@router.get("/welcome", response_class=HTMLResponse)
async def welcome(request: Request):
    """A new account's first screen: one question, then the script (issue #320)."""
    return templates.TemplateResponse(request, "welcome.html", {"user": None})


@router.get("/profile", response_class=HTMLResponse)
async def profile(request: Request, embed: bool = False):
    """User profile page. With ?embed=1 it is drawn without its bar, for the settings dialog."""
    return templates.TemplateResponse(request, "profile.html", {"user": None, "embedded": embed})


@router.get("/profile/openrouter", response_class=HTMLResponse)
async def openrouter_return(request: Request):
    """Where OpenRouter sends a person back with a one-time code; the page trades it for their key (issue #624)."""
    response = templates.TemplateResponse(request, "openrouter_return.html", {"user": None})
    # The address carries the code: keep it out of the Referer of anything this page loads or links to
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@router.get("/billing", response_class=HTMLResponse)
async def billing(request: Request, embed: bool = False):
    """Billing and subscription page. With ?embed=1 it is drawn without its bar, for the settings dialog."""
    return templates.TemplateResponse(request, "billing.html", {"user": None, "embedded": embed})


@router.get("/verify-email", response_class=HTMLResponse)
async def verify_email_page(request: Request, token: str = None):
    """Email verification page."""
    return templates.TemplateResponse(
        request,
        "verify_email.html",
        {"user": None, "token": token}
    )


@router.get("/invite/{token}", response_class=HTMLResponse)
async def invite_page(request: Request, token: str):
    """Storyboard invitation page; invite.js looks the token up and accepts it."""
    return templates.TemplateResponse(request, "invite.html", {"user": None, "token": token})


@router.get("/storyboards/{storyboard_id}/teleprompter", response_class=HTMLResponse)
async def teleprompter(request: Request, storyboard_id: int):
    """Teleprompter view for storyboard dialogue."""
    return templates.TemplateResponse(
        request,
        "teleprompter.html",
        {"user": None, "storyboard_id": storyboard_id}
    )


@router.get("/storyboards/{storyboard_id}/edit", response_class=HTMLResponse)
async def edit_page(request: Request, storyboard_id: int):
    """The Edit stage (issue #432): send the timeline to Final Cut Pro, then upload and review cuts."""
    return templates.TemplateResponse(
        request,
        "edit.html",
        {"user": None, "storyboard_id": storyboard_id, "stage_page": "edit"}
    )


@router.get("/storyboards/{storyboard_id}/cuts")
async def cuts_page(storyboard_id: int):
    """The old Cuts page (issue #236) is now part of the Edit stage."""
    return RedirectResponse(f"/storyboards/{storyboard_id}/edit", status_code=301)
@router.get("/storyboards/{storyboard_id}/slides", response_class=HTMLResponse)
async def slides_page(request: Request, storyboard_id: int):
    """A project's slides: the slide markdown beside a preview of each slide (issue #445)."""
    return templates.TemplateResponse(
        request,
        "slides.html",
        {"user": None, "storyboard_id": storyboard_id, "stage_page": "slides"}
    )


@router.get("/review/{token}", response_class=HTMLResponse)
async def review_page(request: Request, token: str):
    """A client's review page for one cut; no account needed (issue #237)."""
    return templates.TemplateResponse(
        request,
        "review.html",
        {"user": None, "review_token": token}
    )


@router.get("/cuts/{cut_id}", response_class=HTMLResponse)
async def cut_review_page(request: Request, cut_id: int):
    """Watch a cut in the review player, for people on the project (issue #238)."""
    return templates.TemplateResponse(
        request,
        "cut_review.html",
        {"user": None, "cut_id": cut_id}
    )


@router.get("/storyboards/{storyboard_id}/companion", response_class=HTMLResponse)
async def companion(request: Request, storyboard_id: int):
    """The edit companion: script, notes, timeline and comments in a narrow panel beside the edit."""
    return templates.TemplateResponse(request, "companion.html", {"user": None, "storyboard_id": storyboard_id})


@router.get("/storyboards/{storyboard_id}/panel-thumbnails", response_class=HTMLResponse)
async def panel_thumbnails(request: Request, storyboard_id: int):
    """
    Each shot's picture, drawn as the storyboard draws it, for the Final Cut
    panel to take as images. The page is loaded out of sight and signs in with
    the panel's API token from its address.
    """
    return templates.TemplateResponse(request, "panel_thumbnails.html", {"user": None, "storyboard_id": storyboard_id})


@router.get("/workflow", response_class=HTMLResponse)
async def workflow(request: Request):
    """The workflow board: every project in a column for its stage."""
    return templates.TemplateResponse(request, "workflow.html", {"user": None})


@router.get("/calendar", response_class=HTMLResponse)
async def calendar_page(request: Request):
    """The content calendar: projects on their publish dates, by month or as a list (issue #459)."""
    return templates.TemplateResponse(request, "calendar.html", {"user": None})


@router.get("/performance", response_class=HTMLResponse)
async def performance_page(request: Request):
    """The performance dashboard: published videos compared by format, length and hook."""
    return templates.TemplateResponse(request, "performance.html", {"user": None})


@router.get("/storyboards/{storyboard_id}/shoot", response_class=HTMLResponse)
async def shoot(request: Request, storyboard_id: int):
    """The shoot list for a phone on set: tap a shot to mark it filmed."""
    return templates.TemplateResponse(request, "shoot.html", {"user": None, "storyboard_id": storyboard_id, "stage_page": "shoot"})


@router.get("/storyboards/{storyboard_id}/build", response_class=HTMLResponse)
async def build_page(request: Request, storyboard_id: int):
    """The Build stage (issue #460): build steps, what the video needs against nice to have, parts and the build log."""
    return templates.TemplateResponse(request, "build.html", {"user": None, "storyboard_id": storyboard_id, "stage_page": "build"})


@router.get("/storyboards/{storyboard_id}/workflow", response_class=HTMLResponse)
async def workflow_map(request: Request, storyboard_id: int):
    """One project's workflow map: every step, by stage, with who did it and what it produced."""
    return templates.TemplateResponse(request, "workflow_map.html", {"user": None, "storyboard_id": storyboard_id, "stage_page": "map"})


@router.get("/storyboards/{storyboard_id}/documents", response_class=HTMLResponse)
async def project_documents(request: Request, storyboard_id: int):
    """The project's documents: brief, research, outline and the rest, each opened beside the list."""
    return templates.TemplateResponse(request, "project_documents.html", {"user": None, "storyboard_id": storyboard_id, "stage_page": "documents"})


@router.get("/ideas", response_class=HTMLResponse)
async def ideas_page(request: Request):
    """Your ideas bank: ideas that are not projects yet, rated and ranked."""
    return templates.TemplateResponse(request, "ideas.html", {"user": None})
