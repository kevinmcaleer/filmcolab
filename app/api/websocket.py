"""
WebSocket endpoint for real-time storyboard collaboration.
"""
import json
import logging
from typing import Optional, Tuple
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect, Query
from sqlalchemy.orm import Session

from app.models import CollaborationRole, Cut, SessionLocal, User, Storyboard
from app.services.auth import decode_access_token, is_scoped_token, token_can_read_teleprompter, token_version_matches
from app.services.api_tokens import is_api_token, user_for_api_token
from app.services.websocket_manager import manager, teleprompter_manager, valid_control
from app.api.storyboards import get_storyboard_role
from app.api.review_links import open_link, reviewer_from_cookie
from app.services.notes_live import notes_rooms
from app.services.presence import display_name
from app.services.script_sync import storyboard_markdown

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])


BEARER_PROTOCOL = "bearer"


def offered_token(websocket: WebSocket) -> Optional[str]:
    """
    The token a browser offered as WebSocket subprotocols ``bearer, <token>``.
    Browsers can't set headers on a socket, and the subprotocol keeps the
    token out of the URL, and so out of access logs (#94).
    """
    offered = [part.strip() for part in websocket.headers.get("sec-websocket-protocol", "").split(",")]
    if len(offered) >= 2 and offered[0] == BEARER_PROTOCOL:
        return offered[1]
    return None


async def accept_with_token(websocket: WebSocket, query_token: Optional[str]) -> str:
    """
    Accept the socket and return its token: from the subprotocol if offered
    (the answer must name the protocol, or the browser drops the socket), else
    from ?token=, which the Final Cut extension and older pages still use.
    """
    token = offered_token(websocket)
    if token:
        await websocket.accept(subprotocol=BEARER_PROTOCOL)
        return token
    await websocket.accept()
    return query_token or ""


async def receive_message(websocket: WebSocket) -> Optional[dict]:
    """
    The next JSON object from a client, or None for anything else (bad JSON,
    a list, a number), which the caller skips rather than dropping the socket.
    WebSocketDisconnect passes through.
    """
    text = await websocket.receive_text()
    try:
        message = json.loads(text)
    except ValueError:
        logger.debug("Ignored a WebSocket message that is not JSON")
        return None
    return message if isinstance(message, dict) else None


def get_user_from_payload(payload: Optional[dict], db: Session) -> Optional[User]:
    """Return the active user a decoded token was issued to."""
    if not payload:
        return None

    username = payload.get("sub")
    if not username:
        return None

    user = db.query(User).filter(User.username == username).first()
    if not user or not user.is_active or not token_version_matches(payload, user):
        return None
    return user


def stored_script(storyboard_id: int) -> str:
    """The project's script as stored, for the live room to start from."""
    db = SessionLocal()
    try:
        storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
        return storyboard_markdown(db, storyboard) if storyboard else ""
    finally:
        db.close()


def can_edit_storyboard(storyboard_id: int, user: User, db: Session) -> bool:
    """Whether the user may change the storyboard: its owner or an editor."""
    storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
    role = get_storyboard_role(storyboard, user, db) if storyboard else None
    return role in (CollaborationRole.OWNER, CollaborationRole.EDITOR)


def check_socket_access(
    token: str,
    storyboard_id: int,
    db: Session,
    allow_display_token: bool = False
) -> Tuple[Optional[User], Optional[Tuple[int, str]]]:
    """
    Authenticate a WebSocket client and check it may join the storyboard's room.

    Owners and collaborators of any role may join. With allow_display_token, a
    paired phone's display token for this storyboard is accepted too. Returns
    (user, None) on success, or (None, (close_code, reason)) when the socket
    must be closed.
    """
    if token and is_api_token(token):
        # A personal API token, as the Final Cut extension's companion page uses
        user, payload = user_for_api_token(db, token), {}
        if user and not user.is_active:
            user = None
    else:
        payload = decode_access_token(token) if token else None
        user = get_user_from_payload(payload, db)
    if not user:
        return None, (4001, "Authentication failed")

    if is_scoped_token(payload) and not (
        allow_display_token and token_can_read_teleprompter(payload, storyboard_id)
    ):
        return None, (4003, "Access denied")

    storyboard = db.query(Storyboard).filter(Storyboard.id == storyboard_id).first()
    if not storyboard:
        return None, (4004, "Project not found")

    if get_storyboard_role(storyboard, user, db) is None:
        return None, (4003, "Access denied")

    return user, None


@router.websocket("/ws/storyboard/{storyboard_id}")
async def websocket_endpoint(
    websocket: WebSocket,
    storyboard_id: int,
    token: Optional[str] = Query(None)
):
    """
    WebSocket endpoint for real-time storyboard updates.

    Connect with: new WebSocket("ws://host/ws/storyboard/{id}", ["bearer", token]),
    or ws://host/ws/storyboard/{id}?token={token}

    Message types received:
    - user_joined: A user joined the storyboard
    - user_left: A user left the storyboard
    - card_created: A new card was created
    - card_updated: A card was updated
    - card_deleted: A card was deleted
    - card_reordered: A card was moved to a new position
    - teleprompter_cue: {type, cue: {card_id, line} | null} the script line at
      the top of the teleprompter (line -1 is the card's heading); null when the
      last teleprompter closed. Sent on connect too while a teleprompter is open.

    - welcome: {type, session_id} this socket's id, sent after its first hello
    - presence: {type, people: [{session_id, user_id, name, initials, colour,
      device, view, mode, can_edit, caret}]} everyone who has said hello, in the
      order they joined; sent whenever that changes

    Message types sent by client:
    - script_open: {type, base?, epoch?} start editing live; answered with
      script_state {type, text, version, epoch}, or, for a device coming
      back to the same room with the version it had, script_catchup {type,
      edits: [{ops, client, id}], base, version, epoch}
    - script_saved: {type, version} (sent) the server stored the room's
      text as it was at that version
    - edit: {type, base, ops, id, client} a live edit made on version `base` (ops as
      in app/services/script_ot.py); answered with edit_ack {type, id,
      version}, or resync {type, text, version} when it can't be placed, or
      edit_refused {type, id} for someone who can only view. Everyone else
      gets edit {type, ops, version, session_id}.
    - hello: {type, device, view, mode} what this device is ("Mac", "iPhone"),
      what it shows ("script", "storyboard") and "editing" or "viewing"; send
      it after connecting and again when any of them changes
    - caret: {type, start, end} where this device's caret or selection is in
      the script, or nulls when it left; passed on to the others as
      caret {type, session_id, start, end}. Only from people who can edit.
    - teleprompter_seek: {type, card_id, line} move the open teleprompters to
      this script line (picked in the editor or by dragging the playhead)
    - ping: {type: "ping"}
    """
    logger.info(f"WebSocket connection attempt for storyboard {storyboard_id}")

    # Accept the WebSocket connection first
    token = await accept_with_token(websocket, token)
    logger.info(f"WebSocket accepted for storyboard {storyboard_id}")

    # Create database session manually (Depends doesn't work with WebSockets)
    db = SessionLocal()
    try:
        user, refusal = check_socket_access(token, storyboard_id, db)
        if refusal:
            logger.warning(f"WebSocket refused for storyboard {storyboard_id}: {refusal[1]}")
            await websocket.close(code=refusal[0], reason=refusal[1])
            return

        user_id = user.id  # Store before closing db session
        name = display_name(user.full_name, user.username)
        can_edit = can_edit_storyboard(storyboard_id, user, db)
    finally:
        db.close()

    # Add to the storyboard room and tell the others
    await manager.join(websocket, storyboard_id, user_id, name=name, can_edit=can_edit)

    cue = teleprompter_manager.get_cue(storyboard_id)
    if cue:
        await websocket.send_json({"type": "teleprompter_cue", "cue": cue})

    try:
        while True:
            data = await receive_message(websocket)
            if data is None:
                continue

            # Handle ping/pong for connection health
            if data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})

            elif data.get("type") == "teleprompter_seek":
                await seek_teleprompter(storyboard_id, data, websocket)

            elif data.get("type") == "hello":
                await manager.hello(websocket, storyboard_id, data)

            elif data.get("type") == "caret":
                await manager.move_caret(websocket, storyboard_id, data)

            elif data.get("type") == "script_open":
                await manager.open_script(websocket, storyboard_id, lambda: stored_script(storyboard_id), data)

            elif data.get("type") == "edit":
                await manager.edit_script(websocket, storyboard_id, data)

    except WebSocketDisconnect:
        pass
    except Exception as e:
        logger.error("WebSocket error on storyboard %s: %s", storyboard_id, e)
    finally:
        # Every way out tells the others, so their "N here" counts stay right
        await manager.leave(websocket, storyboard_id, user_id)


@router.websocket("/ws/teleprompter/{storyboard_id}")
async def teleprompter_websocket(
    websocket: WebSocket,
    storyboard_id: int,
    token: Optional[str] = Query(None)
):
    """
    WebSocket endpoint for teleprompter remote control sync.

    Connect with: new WebSocket("ws://host/ws/teleprompter/{id}", ["bearer", token]),
    or ws://host/ws/teleprompter/{id}?token={token}

    Message types sent by client:
    - control: {type: "control", control: "speed|fontSize|shot|play|restart|mirror|position", value: any}
      position is the scroll position in virtual px (see teleprompter.js); the
      device that last changed a control sends it on every jump and every
      250 ms while playing
    - cue: {type: "cue", card_id: int, line: int} the script line now at the
      top of the driving device's screen; relayed to the storyboard editor as
      teleprompter_cue
    - place: {type: "place", shot: int|"all", position: number,
      cue: {card_id, line}|null} where the device moved by itself after a
      teleprompter_seek (with its cue) or script_changed; recorded for devices
      that join later, not broadcast
    - ping: {type: "ping"}

    Message types received:
    - teleprompter_state: Sent once on connect: {type, state: {speed, fontSize,
      shot, play, position, seek, updated_at}} with the latest value of each
      control in the room. An empty state means the room is new and the client
      should seed it with its own preferences. A new room may also carry
      seek: {card_id, line}, a line picked on the storyboard page while no
      teleprompter was open, to start from.
    - connection_count: Number of connected teleprompter clients
    - script_changed: The storyboard's cards changed; reload the script
    - teleprompter_control: Control change from another client
    - pong: Response to ping
    """
    logger.info(f"Teleprompter WebSocket connection attempt for storyboard {storyboard_id}")

    # Accept before checking access so a refusal reaches the browser as a close
    # code (4001/4003/4004) rather than a failed handshake
    token = await accept_with_token(websocket, token)

    db = SessionLocal()
    try:
        user, refusal = check_socket_access(token, storyboard_id, db, allow_display_token=True)
        if refusal:
            logger.warning(f"Teleprompter WebSocket refused for storyboard {storyboard_id}: {refusal[1]}")
            await websocket.close(code=refusal[0], reason=refusal[1])
            return

        user_id = user.id
    finally:
        db.close()

    # Connect to the teleprompter room
    await teleprompter_manager.connect(websocket, storyboard_id, user_id)

    try:
        while True:
            data = await receive_message(websocket)
            if data is None:
                continue

            if data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})

            elif data.get("type") == "control":
                if not valid_control(data.get("control"), data.get("value")):
                    logger.debug("Dropped teleprompter control %r", data.get("control"))
                    continue
                # Broadcast control change to all other clients
                await teleprompter_manager.broadcast_control(
                    storyboard_id,
                    data.get("control"),
                    data.get("value"),
                    user_id,
                    exclude=websocket
                )

            elif data.get("type") == "place":
                teleprompter_manager.record_place(
                    storyboard_id, data.get("shot"), data.get("position"), data.get("cue")
                )

            elif data.get("type") == "cue":
                cue = teleprompter_manager.record_cue(
                    storyboard_id, data.get("card_id"), data.get("line")
                )
                if cue:
                    await manager.broadcast(storyboard_id, {"type": "teleprompter_cue", "cue": cue})

    except WebSocketDisconnect:
        pass
    except Exception as e:
        logger.error("Teleprompter WebSocket error on storyboard %s: %s", storyboard_id, e)
    finally:
        teleprompter_manager.disconnect(websocket, storyboard_id, user_id)
        await teleprompter_manager.broadcast_connection_count(storyboard_id)
        await clear_cue_if_closed(storyboard_id)


async def seek_teleprompter(storyboard_id: int, data: dict, sender: WebSocket):
    """
    Send the open teleprompters to a script line picked on the storyboard page,
    and show it in the storyboard's other editors.
    """
    if teleprompter_manager.get_connection_count(storyboard_id) == 0:
        teleprompter_manager.record_pending_seek(storyboard_id, data.get("card_id"), data.get("line"))
        return
    cue = teleprompter_manager.record_cue(storyboard_id, data.get("card_id"), data.get("line"))
    if not cue:
        return
    await teleprompter_manager.broadcast(storyboard_id, {"type": "teleprompter_seek", "cue": cue})
    await manager.broadcast(storyboard_id, {"type": "teleprompter_cue", "cue": cue}, exclude=sender)


async def clear_cue_if_closed(storyboard_id: int):
    """Tell the storyboard editor to drop its marker once no teleprompter is open."""
    if teleprompter_manager.get_connection_count(storyboard_id) == 0:
        await manager.broadcast(storyboard_id, {"type": "teleprompter_cue", "cue": None})


# --- Live notes on a cut (#243) -------------------------------------------------

async def stay_in_notes_room(websocket: WebSocket, cut_id: int) -> None:
    """Hold a socket in a cut's notes room until it closes; answer pings."""
    notes_rooms.join(cut_id, websocket)
    try:
        while True:
            data = await websocket.receive_json()
            if data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        pass
    except Exception as error:
        logger.info(f"Notes socket on cut {cut_id} closed: {error}")
    finally:
        notes_rooms.leave(cut_id, websocket)


@router.websocket("/ws/cuts/{cut_id}/notes")
async def member_notes_socket(websocket: WebSocket, cut_id: int, token: Optional[str] = Query(None)):
    """
    Live notes for project members: sends ``{"type": "notes_changed"}``
    whenever a note, reply or status on the cut changes.
    """
    token = await accept_with_token(websocket, token)
    db = SessionLocal()
    try:
        cut = db.get(Cut, cut_id)
        if cut is None:
            await websocket.close(code=4004, reason="Cut not found")
            return
        _, refusal = check_socket_access(token, cut.storyboard_id, db)
        if refusal:
            await websocket.close(code=refusal[0], reason=refusal[1])
            return
    finally:
        db.close()
    await stay_in_notes_room(websocket, cut_id)


@router.websocket("/ws/review/{token}/notes")
async def guest_notes_socket(websocket: WebSocket, token: str):
    """Live notes for a client on a review link, signed in by their link cookie."""
    await websocket.accept()
    db = SessionLocal()
    try:
        try:
            link = open_link(token, db)
        except HTTPException:
            await websocket.close(code=4004, reason="This review link can't be opened")
            return
        if reviewer_from_cookie(link, websocket, db) is None:
            await websocket.close(code=4001, reason="Join the review first")
            return
        cut_id = link.cut_id
    finally:
        db.close()
    await stay_in_notes_room(websocket, cut_id)
