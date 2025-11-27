"""
WebSocket endpoint for real-time storyboard collaboration.
"""
import logging
from typing import Optional
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query
from sqlalchemy.orm import Session

from app.models import SessionLocal, User, Storyboard
from app.services.auth import decode_access_token
from app.services.websocket_manager import manager

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])


def get_user_from_token(token: str, db: Session) -> Optional[User]:
    """Validate token and return user."""
    if not token:
        return None

    payload = decode_access_token(token)
    if not payload:
        return None

    username = payload.get("sub")
    if not username:
        return None

    user = db.query(User).filter(User.username == username).first()
    return user if user and user.is_active else None


@router.websocket("/ws/storyboard/{storyboard_id}")
async def websocket_endpoint(
    websocket: WebSocket,
    storyboard_id: int,
    token: str = Query(...)
):
    """
    WebSocket endpoint for real-time storyboard updates.

    Connect with: ws://host/ws/storyboard/{id}?token={jwt_token}

    Message types received:
    - user_joined: A user joined the storyboard
    - user_left: A user left the storyboard
    - card_created: A new card was created
    - card_updated: A card was updated
    - card_deleted: A card was deleted
    - card_reordered: A card was moved to a new position
    """
    logger.info(f"WebSocket connection attempt for storyboard {storyboard_id}")

    # Accept the WebSocket connection first
    await websocket.accept()
    logger.info(f"WebSocket accepted for storyboard {storyboard_id}")

    # Create database session manually (Depends doesn't work with WebSockets)
    db = SessionLocal()
    try:
        # Authenticate user
        user = get_user_from_token(token, db)
        if not user:
            logger.warning(f"WebSocket auth failed for storyboard {storyboard_id}")
            await websocket.close(code=4001, reason="Authentication failed")
            return

        logger.info(f"WebSocket auth successful for user {user.id}")

        # Verify user has access to storyboard
        storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
        if not storyboard:
            logger.warning(f"Storyboard {storyboard_id} not found")
            await websocket.close(code=4004, reason="Storyboard not found")
            return

        # Check ownership or collaboration access
        if storyboard.user_id != user.id:
            # TODO: Check if user is a collaborator when that feature is added
            logger.warning(f"User {user.id} denied access to storyboard {storyboard_id}")
            await websocket.close(code=4003, reason="Access denied")
            return

        user_id = user.id  # Store before closing db session
    finally:
        db.close()

    # Add to the storyboard room
    if storyboard_id not in manager.active_connections:
        manager.active_connections[storyboard_id] = set()
    manager.active_connections[storyboard_id].add(websocket)
    logger.info(f"WebSocket connected: user {user_id} to storyboard {storyboard_id}")

    # Notify others that a user joined
    await manager.broadcast(
        storyboard_id,
        {
            "type": "user_joined",
            "user_id": user_id,
            "active_users": len(manager.active_connections[storyboard_id])
        },
        exclude=websocket
    )

    try:
        while True:
            # Keep connection alive and handle any client messages
            data = await websocket.receive_json()

            # Handle ping/pong for connection health
            if data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})

    except WebSocketDisconnect:
        manager.disconnect(websocket, storyboard_id, user_id)
        # Notify others that user left
        await manager.broadcast(
            storyboard_id,
            {
                "type": "user_left",
                "user_id": user_id,
                "active_users": manager.get_active_user_count(storyboard_id)
            }
        )
    except Exception as e:
        logger.error(f"WebSocket error: {e}")
        manager.disconnect(websocket, storyboard_id, user_id)
