"""
User authentication and account management API endpoints.
"""
import logging
from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status, BackgroundTasks
from sqlalchemy.orm import Session

from app.models import get_db, User, Account, AccountType
from app.api.schemas import (
    RegisterResponse, UserCreate, UserLogin, UserResponse, UserUpdate,
    Token, AccountResponse, UserWithAccountResponse
)
from app.api.dependencies import get_current_active_user, get_session_user
from app.services.auth import (
    REFRESH_TOKEN_SCOPE, create_access_token, create_session_tokens, decode_access_token,
    get_password_hash, token_version_matches, verify_password,
)
from app.services.email import (
    create_verification_token,
    send_verification_email,
    verify_email_token,
    is_email_configured,
)
from app.services.rate_limit import check_rate, over_limit, rate_limited
from config.settings import settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["authentication"])

# Credential stuffing and sign-up spam (#62): per client address, and for
# logins also per username so many addresses can't hammer one account
login_rate = rate_limited("login", limit=10)
register_rate = rate_limited("register", limit=10)
resend_rate = rate_limited("resend-verification", limit=5)
FAILED_LOGINS_PER_USERNAME = 5


def failed_login_key(username: str) -> str:
    return f"login-failed:{username.strip().lower()}"


@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(register_rate)])
async def register(
    user_data: UserCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    """
    Register a new user with a free account.
    Sends verification email if email is configured.

    Args:
        user_data: User registration data
        background_tasks: Background task runner
        db: Database session

    Returns:
        Created user

    Raises:
        HTTPException: If email or username already exists
    """
    # Check if email exists
    existing_user = db.query(User).filter(User.email == user_data.email).first()
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email already registered"
        )

    # Check if username exists
    existing_username = db.query(User).filter(User.username == user_data.username).first()
    if existing_username:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username already taken"
        )

    # Create user
    hashed_password = get_password_hash(user_data.password)
    user = User(
        email=user_data.email,
        username=user_data.username,
        full_name=user_data.full_name,
        hashed_password=hashed_password,
        is_active=True,
        is_verified=False
    )
    db.add(user)
    db.flush()  # for user.id

    # Create free account, in the same transaction: a user is never left
    # without one, which every later request would refuse (#65)
    account = Account(
        user_id=user.id,
        account_type=AccountType.FREE
    )
    db.add(account)
    db.commit()
    db.refresh(user)

    # Send verification email in background
    if is_email_configured():
        token = create_verification_token(db, user)
        background_tasks.add_task(send_verification_email, user, token)
        logger.info(f"Verification email queued for user {user.id}")

    logger.info(f"New user registered: {user.username} (ID: {user.id})")
    # Signed in straight away, so the next screen is their first project (issue #320)
    return RegisterResponse(**UserResponse.model_validate(user).model_dump(), access_token=access_token_for(user))


def access_token_for(user: User) -> str:
    """A bearer token for the user, as logging in gives."""
    return create_access_token(
        data={"sub": user.username, "tv": user.token_version or 0},
        expires_delta=timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
    )


@router.post("/login", response_model=Token, dependencies=[Depends(login_rate)])
async def login(credentials: UserLogin, db: Session = Depends(get_db)):
    """
    Login user and return access token.
    
    Args:
        credentials: Login credentials
        db: Database session
        
    Returns:
        Access token
        
    Raises:
        HTTPException: If credentials are invalid
    """
    if over_limit(failed_login_key(credentials.username), FAILED_LOGINS_PER_USERNAME, 60):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail="Too many wrong passwords for this account. Wait a minute and try again.")

    # Find user by username
    user = db.query(User).filter(User.username == credentials.username).first()

    if not user or not verify_password(credentials.password, user.hashed_password):
        check_rate(failed_login_key(credentials.username), FAILED_LOGINS_PER_USERNAME, 60)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Inactive user"
        )
    
    access_token = access_token_for(user)
    
    logger.info(f"User logged in: {user.username} (ID: {user.id})")
    return {"access_token": access_token, "token_type": "bearer"}


@router.get("/me", response_model=UserWithAccountResponse)
async def get_current_user_info(
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db)
):
    """
    Get current user information with account details.

    Args:
        current_user: Current authenticated user
        db: Database session

    Returns:
        User information with account
    """
    # Ensure account is loaded
    account = db.query(Account).filter(Account.user_id == current_user.id).first()

    return {
        "id": current_user.id,
        "email": current_user.email,
        "username": current_user.username,
        "full_name": current_user.full_name,
        "is_active": current_user.is_active,
        "is_verified": current_user.is_verified,
        "created_at": current_user.created_at,
        "theme": current_user.theme,
        "words_per_minute": current_user.words_per_minute,
        "writing_style": current_user.writing_style,
        "account": account
    }


@router.put("/me", response_model=UserResponse)
async def update_current_user(
    user_update: UserUpdate,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db)
):
    """
    Update current user information.
    
    Args:
        user_update: User update data
        current_user: Current authenticated user
        db: Database session
        
    Returns:
        Updated user
    """
    email_changed = bool(user_update.email) and user_update.email != current_user.email
    if email_changed:
        # Check if email is already taken by another user
        existing = db.query(User).filter(
            User.email == user_update.email,
            User.id != current_user.id
        ).first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Email already registered"
            )
        current_user.email = user_update.email
        # A new address is unproven until its owner clicks the link (#62)
        current_user.is_verified = False
    
    if user_update.full_name is not None:
        current_user.full_name = user_update.full_name
    
    if user_update.theme is not None:
        current_user.theme = user_update.theme

    if user_update.words_per_minute is not None:
        current_user.words_per_minute = user_update.words_per_minute

    if user_update.writing_style is not None:
        current_user.writing_style = None if user_update.writing_style == "auto" else user_update.writing_style

    if user_update.password:
        current_user.hashed_password = get_password_hash(user_update.password)
        # Every other device has to log in with the new password (#94); this
        # browser gets a fresh refresh cookie, so it carries on
        current_user.token_version = (current_user.token_version or 0) + 1
        set_refresh_cookie(response, request, current_user)
    
    db.commit()
    db.refresh(current_user)

    if email_changed and is_email_configured():
        token = create_verification_token(db, current_user)
        background_tasks.add_task(send_verification_email, current_user, token)

    logger.info(f"User updated: {current_user.username} (ID: {current_user.id})")
    return current_user


@router.get("/account", response_model=AccountResponse)
async def get_account_info(
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db)
):
    """
    Get current user's account information.

    Args:
        current_user: Current authenticated user
        db: Database session

    Returns:
        Account information
    """
    account = db.query(Account).filter(Account.user_id == current_user.id).first()
    if not account:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Account not found"
        )

    return account


@router.get("/verify-email")
async def verify_email(token: str, db: Session = Depends(get_db)):
    """
    Verify user email with token.

    Args:
        token: Verification token from email link
        db: Database session

    Returns:
        Success message

    Raises:
        HTTPException: If token is invalid, expired, or already used
    """
    success, message, user = verify_email_token(db, token)

    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=message
        )

    return {"message": message, "email": user.email}


@router.post("/resend-verification", dependencies=[Depends(resend_rate)])
async def resend_verification(
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db)
):
    """
    Resend verification email to current user.

    Args:
        background_tasks: Background task runner
        current_user: Current authenticated user
        db: Database session

    Returns:
        Success message

    Raises:
        HTTPException: If email already verified or email not configured
    """
    if current_user.is_verified:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email is already verified"
        )

    if not is_email_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Email service is not configured"
        )

    token = create_verification_token(db, current_user)
    background_tasks.add_task(send_verification_email, current_user, token)

    logger.info(f"Resent verification email to user {current_user.id}")
    return {"message": "Verification email sent"}


# --- Sessions: refresh cookie, log out, log out everywhere (#94) ---------------

REFRESH_COOKIE = "fc_refresh"


def set_refresh_cookie(response: Response, request: Request, user: User) -> str:
    """Put a new refresh token in an httpOnly cookie; returns the matching access token."""
    access, refresh = create_session_tokens(user)
    response.set_cookie(
        REFRESH_COOKIE, refresh,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 3600,
        httponly=True, samesite="strict", secure=request.url.scheme == "https", path="/api/auth",
    )
    return access


def clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth")


@router.post("/session", status_code=status.HTTP_204_NO_CONTENT)
async def start_session(request: Request, response: Response, current_user: User = Depends(get_session_user)):
    """
    Give this browser a refresh cookie for the login token it holds. The login
    page calls it straight after logging in or registering.
    """
    set_refresh_cookie(response, request, current_user)


@router.post("/refresh", response_model=Token)
async def refresh_session(request: Request, response: Response, db: Session = Depends(get_db)):
    """
    A new access token from the refresh cookie, which is renewed too, so an
    editor in use never drops to the login page. 401 when the cookie is
    missing, expired, or from before a password change or log out everywhere.
    """
    payload = decode_access_token(request.cookies.get(REFRESH_COOKIE, ""))
    user = None
    if payload and payload.get("scope") == REFRESH_TOKEN_SCOPE:
        user = db.query(User).filter(User.username == payload.get("sub")).first()
    if not user or not user.is_active or not token_version_matches(payload, user):
        clear_refresh_cookie(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Log in again.",
                            headers={"WWW-Authenticate": "Bearer"})
    access = set_refresh_cookie(response, request, user)
    return {"access_token": access, "token_type": "bearer"}


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(response: Response):
    """Forget this browser's refresh cookie. The page drops its access token itself."""
    clear_refresh_cookie(response)


@router.post("/logout-everywhere", status_code=status.HTTP_204_NO_CONTENT)
async def logout_everywhere(
    response: Response,
    current_user: User = Depends(get_session_user),
    db: Session = Depends(get_db),
):
    """End every session this user has, on every device, this one included."""
    current_user.token_version = (current_user.token_version or 0) + 1
    db.commit()
    clear_refresh_cookie(response)
    logger.info("User %s logged out everywhere", current_user.id)
