"""
Email service for sending verification and notification emails.
"""
import json
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from fastapi_mail import FastMail, MessageSchema, ConnectionConfig, MessageType
from jinja2 import Environment, FileSystemLoader
from sqlalchemy.orm import Session

from config.settings import settings
from app.models import User, EmailVerificationToken

logger = logging.getLogger(__name__)

# Email configuration
email_conf = ConnectionConfig(
    MAIL_USERNAME=settings.MAIL_USERNAME,
    MAIL_PASSWORD=settings.MAIL_PASSWORD,
    MAIL_FROM=settings.MAIL_FROM,
    MAIL_PORT=settings.MAIL_PORT,
    MAIL_SERVER=settings.MAIL_SERVER,
    MAIL_FROM_NAME=settings.MAIL_FROM_NAME,
    MAIL_STARTTLS=settings.MAIL_STARTTLS,
    MAIL_SSL_TLS=settings.MAIL_SSL_TLS,
    USE_CREDENTIALS=True,
    VALIDATE_CERTS=True,
    TEMPLATE_FOLDER=Path(__file__).parent.parent / "templates" / "email"
)


def is_email_configured() -> bool:
    """Check if email is properly configured."""
    return bool(settings.MAIL_USERNAME and settings.MAIL_PASSWORD)


def create_verification_token(db: Session, user: User) -> EmailVerificationToken:
    """
    Create a new email verification token for a user.

    Args:
        db: Database session
        user: User to create token for

    Returns:
        Created verification token
    """
    expires_at = datetime.now(timezone.utc) + timedelta(days=settings.EMAIL_VERIFICATION_EXPIRE_DAYS)

    token = EmailVerificationToken(
        user_id=user.id,
        expires_at=expires_at
    )
    db.add(token)
    db.commit()
    db.refresh(token)

    logger.info(f"Created verification token for user {user.id}")
    return token


def get_verification_token(db: Session, token: str) -> Optional[EmailVerificationToken]:
    """
    Get a verification token by its value.

    Args:
        db: Database session
        token: Token string to look up

    Returns:
        EmailVerificationToken if found, None otherwise
    """
    return db.query(EmailVerificationToken).filter(
        EmailVerificationToken.token == token
    ).first()


def verify_email_token(db: Session, token: str) -> tuple[bool, str, Optional[User]]:
    """
    Verify an email verification token and mark the user as verified.

    Args:
        db: Database session
        token: Token string to verify

    Returns:
        Tuple of (success, message, user)
    """
    verification_token = get_verification_token(db, token)

    if not verification_token:
        return False, "Invalid verification token", None

    if verification_token.used_at:
        return False, "Token has already been used", None

    # Postgres returns timezone-aware values for DateTime(timezone=True) columns,
    # SQLite returns naive ones (stored as UTC); compare both as aware UTC.
    expires_at = verification_token.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        return False, "Token has expired", None

    user = db.query(User).filter(User.id == verification_token.user_id).first()
    if not user:
        return False, "User not found", None

    if user.is_verified:
        return False, "Email is already verified", user

    # Mark token as used
    verification_token.used_at = datetime.now(timezone.utc)

    # Mark user as verified
    user.is_verified = True

    db.commit()
    db.refresh(user)

    logger.info(f"Email verified for user {user.id}")
    return True, "Email verified successfully", user


TOKENS_FILE = Path(__file__).parent.parent / "static" / "design" / "tokens.json"


def email_theme() -> dict:
    """The app's Light theme for an email template.

    Mail clients read neither the app's stylesheets nor CSS variables, so an
    email takes the token values themselves and writes them inline.

    Returns:
        ``color`` (token name with underscores to its Light value) and ``font``
        (the sans family, safe inside a style attribute)
    """
    tokens = json.loads(TOKENS_FILE.read_text())
    return {
        "color": {
            token["name"].replace("-", "_"): token["value"]["light"]
            for token in tokens["color"]["tokens"]
        },
        "font": tokens["type"]["families"]["sans"].replace('"', "'"),
    }


def get_verification_url(token: str) -> str:
    """Generate the full verification URL."""
    return f"{settings.APP_BASE_URL}/verify-email?token={token}"


async def send_verification_email(user: User, token: EmailVerificationToken) -> bool:
    """
    Send a verification email to a user.

    Args:
        user: User to send email to
        token: Verification token

    Returns:
        True if email sent successfully, False otherwise
    """
    if not is_email_configured():
        logger.warning("Email not configured, skipping verification email")
        return False

    verification_url = get_verification_url(token.token)

    # Load and render email template
    template_dir = Path(__file__).parent.parent / "templates" / "email"
    env = Environment(loader=FileSystemLoader(template_dir), autoescape=True)

    try:
        template = env.get_template("verification.html")
        html_content = template.render(
            username=user.username,
            verification_url=verification_url,
            app_name=settings.APP_NAME,
            expire_days=settings.EMAIL_VERIFICATION_EXPIRE_DAYS,
            **email_theme()
        )
    except Exception as e:
        logger.error(f"Failed to render email template: {e}")
        return False

    message = MessageSchema(
        subject=f"Verify your {settings.APP_NAME} email",
        recipients=[user.email],
        body=html_content,
        subtype=MessageType.html
    )

    fm = FastMail(email_conf)

    try:
        await fm.send_message(message)
        logger.info(f"Verification email sent to {user.email}")
        return True
    except Exception as e:
        logger.error(f"Failed to send verification email to {user.email}: {e}")
        return False


async def resend_verification_email(db: Session, user: User) -> tuple[bool, str]:
    """
    Resend verification email to a user.
    Creates a new token and sends email.

    Args:
        db: Database session
        user: User to resend email to

    Returns:
        Tuple of (success, message)
    """
    if user.is_verified:
        return False, "Email is already verified"

    if not is_email_configured():
        return False, "Email service is not configured"

    token = create_verification_token(db, user)
    success = await send_verification_email(user, token)

    if success:
        return True, "Verification email sent"
    else:
        return False, "Failed to send verification email"


ROLE_LABELS = {"editor": "an editor", "viewer": "a viewer"}


def render_invitation_email(storyboard_title: str, inviter: str, role: str, invite_url: str) -> str:
    """The invitation email's HTML. Autoescaped: the title and names are user text."""
    template_dir = Path(__file__).parent.parent / "templates" / "email"
    env = Environment(loader=FileSystemLoader(template_dir), autoescape=True)
    return env.get_template("invitation.html").render(
        storyboard_title=storyboard_title,
        inviter=inviter,
        role_label=ROLE_LABELS.get(role, role),
        invite_url=invite_url,
        app_name=settings.APP_NAME,
        expire_days=settings.INVITATION_EXPIRE_DAYS,
    )


async def send_invitation_email(
    email: str, storyboard_title: str, inviter: str, role: str, invite_url: str
) -> bool:
    """Send a storyboard invitation link. Returns True when it was sent."""
    if not is_email_configured():
        logger.warning("Email not configured, skipping invitation email")
        return False

    message = MessageSchema(
        subject=f"{inviter} invited you to {storyboard_title} on {settings.APP_NAME}",
        recipients=[email],
        body=render_invitation_email(storyboard_title, inviter, role, invite_url),
        subtype=MessageType.html
    )
    try:
        await FastMail(email_conf).send_message(message)
        logger.info(f"Invitation email sent for storyboard '{storyboard_title}'")
        return True
    except Exception as e:
        logger.error(f"Failed to send invitation email: {e}")
        return False


def render_review_link_email(
    cut_title: str, sender: str, review_url: str, message: str = "",
    expires: str = "", has_password: bool = False,
) -> str:
    """The review link email's HTML (issue #237). Autoescaped: titles, names and the message are user text."""
    template_dir = Path(__file__).parent.parent / "templates" / "email"
    env = Environment(loader=FileSystemLoader(template_dir), autoescape=True)
    return env.get_template("review_link.html").render(
        app_name=settings.APP_NAME,
        cut_title=cut_title,
        sender=sender,
        review_url=review_url,
        message=message,
        expires=expires,
        has_password=has_password,
        **email_theme(),
    )


async def send_review_link_email(email: str, subject: str, html: str) -> bool:  # pragma: no cover - needs SMTP
    """Send a review link to a client. Returns True when it was sent."""
    if not is_email_configured():
        logger.warning("Email not configured, skipping review link email")
        return False
    message = MessageSchema(subject=subject, recipients=[email], body=html, subtype=MessageType.html)
    try:
        await FastMail(email_conf).send_message(message)
        logger.info("Review link email sent")
        return True
    except Exception as error:  # noqa: BLE001
        logger.error("Failed to send review link email: %s", error)
        return False
