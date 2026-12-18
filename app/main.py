"""
Main FastAPI application entry point.
"""
import asyncio
import contextlib
import logging
from fastapi import FastAPI
from starlette.routing import Route
from fastapi.middleware.cors import CORSMiddleware
from app.services.security_headers import SecurityHeaders
from app.services.static_serving import CompressText, VersionedStaticFiles
from config.settings import settings

# Import API routers
from app.api.auth import router as auth_router
from app.api.api_tokens import router as api_tokens_router
from app.api.storyboards import router as storyboards_router
from app.api.collaborators import router as collaborators_router
from app.api.invitations import router as invitations_router
from app.api.cards import router as cards_router, scenes_router
from app.api.characters import router as characters_router
from app.api.metadata import router as metadata_router
from app.api.script import router as script_router
from app.api.placeholders import router as placeholders_router
from app.api.websocket import router as websocket_router
from app.api.web import router as web_router
from app.api.export import router as export_router
from app.api.lists import router as lists_router
from app.api.comments import router as comments_router
from app.api.sequence_starts import router as sequence_starts_router
from app.api.teleprompter import router as teleprompter_router
from app.api.folders import router as folders_router
from app.api.videos import router as videos_router
from app.api.workflow import router as workflow_router
from app.api.templates import router as templates_router
from app.api.performance import router as performance_router
from app.api.whats_new import router as whats_new_router
from app.api.cuts import router as cuts_router
from app.api.pictures import router as pictures_router
from app.api.review_links import router as review_links_router
from app.api.video_notes import router as video_notes_router
from app.api.cut_chapters import router as cut_chapters_router
from app.api.cut_frames import router as cut_frames_router
from app.api.cut_transcripts import router as cut_transcripts_router
from app.api.script_match import router as script_match_router
from app.api.cut_shorts import router as cut_shorts_router
from app.api.documents import router as documents_router
from app.api.creative_direction import router as creative_direction_router
from app.api.ideas import router as ideas_router
from app.api.obsidian_import import router as obsidian_import_router
from app.api.script_checks import router as script_checks_router
from app.api.ai import router as ai_router
from app.api.coach import router as coach_router
from app.api.footage import router as footage_router
from app.api.publish_pack import router as publish_pack_router
from app.api.quick_notes import router as quick_notes_router
from app.api.build_stage import router as build_stage_router
from app.api.schedule import feed_router as calendar_feed_router
from app.api.schedule import router as schedule_router
from app.api.slides import router as slides_router
from app.api.slide_styles import router as slide_styles_router
from app.mcp_server.http import mcp_endpoint
from app.services import log_redaction

# Configure logging
logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL),
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
)
logger = logging.getLogger(__name__)

# No tokens from WebSocket URLs in uvicorn's logs (#94)
log_redaction.install()

# Refuse to start with insecure configuration
settings.validate()

@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    # The MCP endpoint's session manager lives as long as the app
    resume_cut_processing()
    stats_task = start_daily_stats()
    async with mcp_endpoint.lifespan():
        yield
    if stats_task:
        stats_task.cancel()


def start_daily_stats():
    """Fetch the public counts of linked videos once a day (issue #203), when a YouTube API key is set."""
    if not settings.YOUTUBE_API_KEY:
        return None
    from app.models import SessionLocal
    from app.services.video_stats import daily_stats_loop
    return asyncio.create_task(daily_stats_loop(SessionLocal))


def resume_cut_processing() -> None:
    """Pick up review cuts that were being processed when the app stopped."""
    from app.models import SessionLocal
    from app.services.cut_processing import resume_unfinished
    from app.services.cut_transcripts import resume_unfinished as resume_transcripts
    try:
        with SessionLocal() as db:
            resumed = resume_unfinished(db)
            transcripts = resume_transcripts(db)
        if resumed or transcripts:
            logger.info("Resumed processing %s cuts and %s transcripts", resumed, transcripts)
    except Exception:  # noqa: BLE001 - the app must start even if the table is missing
        logger.warning("Couldn't check for unfinished cuts", exc_info=True)


# Create FastAPI application
app = FastAPI(
    lifespan=lifespan,
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    debug=settings.DEBUG,
    description="Collaborative filmmaking storyboard application",
)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# nosniff and a referrer policy on every response (#62)
app.add_middleware(SecurityHeaders)

# Pages, scripts, styles and API answers go out compressed (issue #472)
app.add_middleware(CompressText, minimum_size=1000, compresslevel=6)

# Mount static files
app.mount("/static", VersionedStaticFiles(directory="app/static"), name="static")

# Include API routers under /api prefix
app.include_router(auth_router, prefix="/api")
app.include_router(api_tokens_router, prefix="/api")
app.include_router(storyboards_router, prefix="/api")
app.include_router(collaborators_router, prefix="/api")
app.include_router(invitations_router, prefix="/api")
app.include_router(cards_router, prefix="/api")
app.include_router(scenes_router, prefix="/api")
app.include_router(characters_router, prefix="/api")
app.include_router(metadata_router, prefix="/api")
app.include_router(script_router, prefix="/api")
app.include_router(placeholders_router, prefix="/api")
app.include_router(export_router, prefix="/api")
app.include_router(lists_router, prefix="/api")
app.include_router(comments_router, prefix="/api")
app.include_router(sequence_starts_router, prefix="/api")
app.include_router(teleprompter_router, prefix="/api")
app.include_router(folders_router, prefix="/api")
app.include_router(videos_router, prefix="/api")
app.include_router(workflow_router, prefix="/api")
app.include_router(templates_router, prefix="/api")
app.include_router(performance_router, prefix="/api")
app.include_router(whats_new_router, prefix="/api")
app.include_router(cuts_router, prefix="/api")
app.include_router(pictures_router, prefix="/api")
app.include_router(review_links_router, prefix="/api")
app.include_router(video_notes_router, prefix="/api")
app.include_router(cut_chapters_router, prefix="/api")
app.include_router(cut_frames_router, prefix="/api")
app.include_router(cut_transcripts_router, prefix="/api")
app.include_router(script_match_router, prefix="/api")
app.include_router(cut_shorts_router, prefix="/api")
app.include_router(documents_router, prefix="/api")
app.include_router(creative_direction_router, prefix="/api")
app.include_router(ideas_router, prefix="/api")
app.include_router(obsidian_import_router, prefix="/api")
app.include_router(script_checks_router, prefix="/api")
app.include_router(ai_router, prefix="/api")
app.include_router(coach_router, prefix="/api")
app.include_router(footage_router, prefix="/api")
app.include_router(publish_pack_router, prefix="/api")
app.include_router(quick_notes_router, prefix="/api")
app.include_router(build_stage_router, prefix="/api")
app.include_router(schedule_router, prefix="/api")
app.include_router(calendar_feed_router)
app.include_router(slides_router, prefix="/api")
app.include_router(slide_styles_router, prefix="/api")

# MCP server for agents (Issue #80), ahead of the page routes
mcp_endpoint.attach(app)
app.router.routes.insert(0, Route("/mcp", endpoint=mcp_endpoint, methods=["GET", "POST", "DELETE"]))

# Include WebSocket router (no prefix - uses /ws/...)
app.include_router(websocket_router)

# Include web page routes (must be last to avoid conflicts)
app.include_router(web_router)


@app.get("/api/health")
async def health_check():
    """Health check endpoint; also names the running build."""
    return {"status": "healthy", "version": settings.BUILD_VERSION}


@app.get("/api")
async def api_root():
    """API root endpoint."""
    return {
        "name": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "status": "running",
        "docs": "/docs"
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=8000,
        reload=settings.DEBUG,
    )
