"""
Web page routes for serving HTML templates.
"""
from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates

from config.settings import settings

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")
templates.env.globals["app_version"] = settings.APP_VERSION


@router.get("/", response_class=HTMLResponse)
async def index(request: Request):
    """Home page."""
    return templates.TemplateResponse("index.html", {"request": request, "user": None})


@router.get("/login", response_class=HTMLResponse)
async def login(request: Request):
    """Login page."""
    return templates.TemplateResponse("login.html", {"request": request, "user": None})


@router.get("/register", response_class=HTMLResponse)
async def register(request: Request):
    """Registration page."""
    return templates.TemplateResponse("register.html", {"request": request, "user": None})


@router.get("/storyboards", response_class=HTMLResponse)
async def storyboards(request: Request):
    """Storyboards list page."""
    return templates.TemplateResponse("storyboards.html", {"request": request, "user": None})


@router.get("/storyboards/new", response_class=HTMLResponse)
async def new_storyboard(request: Request):
    """New storyboard page (shows modal on storyboards page)."""
    return templates.TemplateResponse("storyboards.html", {"request": request, "user": None})


@router.get("/storyboards/{storyboard_id}", response_class=HTMLResponse)
async def storyboard_detail(request: Request, storyboard_id: int):
    """Storyboard detail page with cards."""
    return templates.TemplateResponse("storyboard_detail.html", {"request": request, "user": None})


@router.get("/profile", response_class=HTMLResponse)
async def profile(request: Request):
    """User profile page."""
    return templates.TemplateResponse("profile.html", {"request": request, "user": None})


@router.get("/billing", response_class=HTMLResponse)
async def billing(request: Request):
    """Billing and subscription page."""
    return templates.TemplateResponse("billing.html", {"request": request, "user": None})


@router.get("/verify-email", response_class=HTMLResponse)
async def verify_email_page(request: Request, token: str = None):
    """Email verification page."""
    return templates.TemplateResponse(
        "verify_email.html",
        {"request": request, "user": None, "token": token}
    )


@router.get("/storyboards/{storyboard_id}/teleprompter", response_class=HTMLResponse)
async def teleprompter(request: Request, storyboard_id: int):
    """Teleprompter view for storyboard dialogue."""
    return templates.TemplateResponse(
        "teleprompter.html",
        {"request": request, "user": None, "storyboard_id": storyboard_id}
    )
