"""
Application settings and configuration.
All configuration is loaded from environment variables.
"""
import os
from typing import List
from dotenv import load_dotenv

# Load environment variables
load_dotenv()


class Settings:
    """Application settings loaded from environment variables."""
    
    # Application
    APP_NAME: str = os.getenv("APP_NAME", "FilmColab")
    APP_VERSION: str = os.getenv("APP_VERSION", "0.1.0")
    DEBUG: bool = os.getenv("DEBUG", "False").lower() == "true"
    SECRET_KEY: str = os.getenv("SECRET_KEY", "")
    
    # Database
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        "postgresql://filmcolab_user:password@192.168.2.1:5433/filmcolab"
    )
    
    # CORS
    ALLOWED_ORIGINS: List[str] = os.getenv(
        "ALLOWED_ORIGINS", 
        "http://localhost:3000,http://localhost:8000"
    ).split(",")
    
    # JWT
    JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY", "")
    JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM", "HS256")
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(
        os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "30")
    )
    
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
    
    # Logging
    LOG_LEVEL: str = os.getenv("LOG_LEVEL", "INFO")
    LOG_FILE: str = os.getenv("LOG_FILE", "logs/filmcolab.log")


settings = Settings()
