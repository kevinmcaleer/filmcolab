"""
Application settings and configuration.
All configuration is loaded from environment variables.
"""
import logging
import os
from typing import List
from dotenv import load_dotenv

# Load environment variables
load_dotenv()


class Settings:
    """Application settings loaded from environment variables."""
    
    # Application
    APP_NAME: str = os.getenv("APP_NAME", "FilmColab")
    APP_VERSION: str = os.getenv("APP_VERSION", "0.3.0")
    # The image build, such as main-1a2b3c4 (the Dockerfile sets it); "dev" outside an image
    BUILD_VERSION: str = os.getenv("BUILD_VERSION", "dev")
    DEBUG: bool = os.getenv("DEBUG", "False").lower() == "true"
    SECRET_KEY: str = os.getenv("SECRET_KEY", "")
    
    # Database
    # No default: a forgotten setting should stop the app, not point it at a
    # database on someone's network with a guessable password (#62)
    DATABASE_URL: str = os.getenv("DATABASE_URL", "")
    
    # CORS
    ALLOWED_ORIGINS: List[str] = os.getenv(
        "ALLOWED_ORIGINS", 
        "http://localhost:3000,http://localhost:8000"
    ).split(",")
    
    # JWT
    JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY", "")
    JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM", "HS256")
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(
        os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "15")
    )
    # The refresh cookie that renews access tokens while someone keeps working (#94)
    REFRESH_TOKEN_EXPIRE_DAYS: int = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "14"))

    # Teleprompter phone pairing
    TELEPROMPTER_PAIRING_MINUTES: int = int(os.getenv("TELEPROMPTER_PAIRING_MINUTES", "10"))
    TELEPROMPTER_DISPLAY_TOKEN_HOURS: int = int(os.getenv("TELEPROMPTER_DISPLAY_TOKEN_HOURS", "12"))
    
    # YouTube: with a Data API key, linked videos also get their publish date and length
    YOUTUBE_API_KEY: str = os.getenv("YOUTUBE_API_KEY", "")

    # AI on a user's own key (issues #158, #159). The master key wraps each stored key's
    # data key: 32 random bytes, base64. Read from a file first (a Docker secret), so it
    # never sits in the database or its backups. Without it, AI features stay off.
    AI_KEYS_MASTER_KEY_FILE: str = os.getenv("AI_KEYS_MASTER_KEY_FILE", "")
    AI_KEYS_MASTER_KEY: str = os.getenv("AI_KEYS_MASTER_KEY", "")
    # Raised when the master key is replaced; older rows are re-wrapped on their next use
    AI_KEYS_MASTER_KEY_VERSION: int = int(os.getenv("AI_KEYS_MASTER_KEY_VERSION", "1"))
    # An earlier master key, kept only while rows wrapped with it remain
    AI_KEYS_PREVIOUS_MASTER_KEY: str = os.getenv("AI_KEYS_PREVIOUS_MASTER_KEY", "")
    # A person's monthly spending stop when they have not set one, in US cents
    AI_DEFAULT_MONTHLY_CAP_CENTS: int = int(os.getenv("AI_DEFAULT_MONTHLY_CAP_CENTS", "500"))
    # AI calls one person may start in a minute
    AI_CALLS_PER_MINUTE: int = int(os.getenv("AI_CALLS_PER_MINUTE", "10"))

    # Stripe
    STRIPE_SECRET_KEY: str = os.getenv("STRIPE_SECRET_KEY", "")
    STRIPE_PUBLISHABLE_KEY: str = os.getenv("STRIPE_PUBLISHABLE_KEY", "")
    STRIPE_WEBHOOK_SECRET: str = os.getenv("STRIPE_WEBHOOK_SECRET", "")
    
    # Account Limits
    FREE_STORYBOARD_LIMIT: int = int(os.getenv("FREE_STORYBOARD_LIMIT", "1"))
    FREE_CARD_LIMIT: int = int(os.getenv("FREE_CARD_LIMIT", "100"))
    PREMIUM_STORYBOARD_LIMIT: int = int(
        os.getenv("PREMIUM_STORYBOARD_LIMIT", "0")
    )
    PREMIUM_CARD_LIMIT: int = int(os.getenv("PREMIUM_CARD_LIMIT", "1000"))
    PRO_STORYBOARD_LIMIT: int = int(os.getenv("PRO_STORYBOARD_LIMIT", "-1"))
    PRO_CARD_LIMIT: int = int(os.getenv("PRO_CARD_LIMIT", "-1"))
    
    # File Upload
    MAX_UPLOAD_SIZE: int = int(os.getenv("MAX_UPLOAD_SIZE", "10485760"))
    UPLOAD_DIR: str = os.getenv("UPLOAD_DIR", "./uploads")

    # Review cuts (epic #252): video uploads, proxies and where they are kept
    CUT_MAX_SIZE: int = int(os.getenv("CUT_MAX_SIZE", str(20 * 1024 ** 3)))
    # Chunks stay under the 100 MB request limit of Cloudflare tunnels
    CUT_CHUNK_SIZE: int = int(os.getenv("CUT_CHUNK_SIZE", str(50 * 1024 ** 2)))
    CUT_WORK_DIR: str = os.getenv("CUT_WORK_DIR", "")
    FFMPEG_PATH: str = os.getenv("FFMPEG_PATH", "ffmpeg")
    FFPROBE_PATH: str = os.getenv("FFPROBE_PATH", "ffprobe")
    # Transcribing cuts (issue #440): "faster-whisper" on this server, or "off"
    TRANSCRIBE_ENGINE: str = os.getenv("TRANSCRIBE_ENGINE", "faster-whisper")
    # Whisper model size: tiny, base, small, medium or large-v3 (bigger is slower and better)
    TRANSCRIBE_MODEL: str = os.getenv("TRANSCRIBE_MODEL", "base")
    # How long a media URL handed to a browser stays usable
    MEDIA_URL_HOURS: int = int(os.getenv("MEDIA_URL_HOURS", "6"))
    # "local" (the uploads volume) or "s3" (S3, Cloudflare R2 or MinIO)
    MEDIA_STORAGE: str = os.getenv("MEDIA_STORAGE", "local")
    MEDIA_S3_BUCKET: str = os.getenv("MEDIA_S3_BUCKET", "")
    MEDIA_S3_ENDPOINT: str = os.getenv("MEDIA_S3_ENDPOINT", "")
    MEDIA_S3_REGION: str = os.getenv("MEDIA_S3_REGION", "")
    MEDIA_S3_ACCESS_KEY: str = os.getenv("MEDIA_S3_ACCESS_KEY", "")
    MEDIA_S3_SECRET_KEY: str = os.getenv("MEDIA_S3_SECRET_KEY", "")
    
    # Logging
    LOG_LEVEL: str = os.getenv("LOG_LEVEL", "INFO")

    # Email
    MAIL_USERNAME: str = os.getenv("MAIL_USERNAME", "")
    MAIL_PASSWORD: str = os.getenv("MAIL_PASSWORD", "")
    MAIL_FROM: str = os.getenv("MAIL_FROM", "no-reply@markdownfilm.kevs.wtf")
    MAIL_PORT: int = int(os.getenv("MAIL_PORT", "587"))
    MAIL_SERVER: str = os.getenv("MAIL_SERVER", "smtp.office365.com")
    MAIL_FROM_NAME: str = os.getenv("MAIL_FROM_NAME", "FilmColab")
    MAIL_STARTTLS: bool = os.getenv("MAIL_STARTTLS", "True").lower() == "true"
    MAIL_SSL_TLS: bool = os.getenv("MAIL_SSL_TLS", "False").lower() == "true"

    # Email Verification
    EMAIL_VERIFICATION_EXPIRE_DAYS: int = int(
        os.getenv("EMAIL_VERIFICATION_EXPIRE_DAYS", "30")
    )
    # How long a storyboard invitation link stays valid
    INVITATION_EXPIRE_DAYS: int = int(os.getenv("INVITATION_EXPIRE_DAYS", "14"))
    APP_BASE_URL: str = os.getenv("APP_BASE_URL", "http://localhost:8000")

    # Script PDFs are rendered in-process; set this to an md2script
    # /convert-text URL to use the hosted converter instead
    MD2SCRIPT_URL: str = os.getenv("MD2SCRIPT_URL", "")

    def validate(self) -> None:
        """
        Fail fast on configuration that would make the app insecure.

        An empty JWT_SECRET_KEY means tokens are signed with an empty key,
        so anyone could forge a login token for any user.
        """
        if not self.JWT_SECRET_KEY:
            raise RuntimeError(
                "JWT_SECRET_KEY is not set. Set it to a long random value, e.g. "
                "`python -c \"import secrets; print(secrets.token_urlsafe(48))\"`."
            )
        if not self.DATABASE_URL:
            raise RuntimeError(
                "DATABASE_URL is not set. Put it in .env, for example "
                "DATABASE_URL=postgresql://user:password@host:5432/markdownfilm, "
                "or DATABASE_URL=sqlite:///./filmcolab.db to try FilmColab locally."
            )
        if not self.DEBUG and any("localhost" in origin for origin in self.ALLOWED_ORIGINS):
            logging.getLogger(__name__).warning(
                "ALLOWED_ORIGINS includes localhost while DEBUG is off; set it to the site's own address."
            )


settings = Settings()
