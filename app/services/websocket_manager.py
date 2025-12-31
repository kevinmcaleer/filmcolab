"""
WebSocket connection manager for real-time collaboration.
Manages connections per storyboard room and broadcasts updates.
"""
import json
import logging
from typing import Dict, Set
from fastapi import WebSocket

logger = logging.getLogger(__name__)


class ConnectionManager:
    """Manages WebSocket connections grouped by storyboard rooms."""

    def __init__(self):
        # Maps storyboard_id -> set of active WebSocket connections
        self.active_connections: Dict[int, Set[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, storyboard_id: int, user_id: int):
        """Accept a WebSocket connection and add to the storyboard room."""
        await websocket.accept()

        if storyboard_id not in self.active_connections:
            self.active_connections[storyboard_id] = set()

        self.active_connections[storyboard_id].add(websocket)
        logger.info(f"User {user_id} connected to storyboard {storyboard_id}")

        # Notify others that a user joined
        await self.broadcast(
            storyboard_id,
            {
                "type": "user_joined",
                "user_id": user_id,
                "active_users": len(self.active_connections[storyboard_id])
            },
            exclude=websocket
        )

    def disconnect(self, websocket: WebSocket, storyboard_id: int, user_id: int):
        """Remove a WebSocket connection from the storyboard room."""
        if storyboard_id in self.active_connections:
            self.active_connections[storyboard_id].discard(websocket)

            # Clean up empty rooms
            if not self.active_connections[storyboard_id]:
                del self.active_connections[storyboard_id]

        logger.info(f"User {user_id} disconnected from storyboard {storyboard_id}")

    async def broadcast(
        self,
        storyboard_id: int,
        message: dict,
        exclude: WebSocket = None
    ):
        """Broadcast a message to all connections in a storyboard room."""
        if storyboard_id not in self.active_connections:
            logger.info(f"No active connections for storyboard {storyboard_id}")
            return

        num_connections = len(self.active_connections[storyboard_id])
        logger.info(f"Broadcasting {message.get('type')} to {num_connections} connections for storyboard {storyboard_id}")

        disconnected = set()
        message_json = json.dumps(message)

        for connection in self.active_connections[storyboard_id]:
            if connection == exclude:
                continue
            try:
                await connection.send_text(message_json)
                logger.info(f"Message sent successfully")
            except Exception as e:
                logger.warning(f"Failed to send message: {e}")
                disconnected.add(connection)

        # Clean up disconnected clients
        for conn in disconnected:
            self.active_connections[storyboard_id].discard(conn)

    async def broadcast_card_created(self, storyboard_id: int, card: dict, user_id: int):
        """Broadcast that a new card was created."""
        await self.broadcast(storyboard_id, {
            "type": "card_created",
            "card": card,
            "user_id": user_id
        })

    async def broadcast_card_updated(self, storyboard_id: int, card: dict, user_id: int):
        """Broadcast that a card was updated."""
        await self.broadcast(storyboard_id, {
            "type": "card_updated",
            "card": card,
            "user_id": user_id
        })

    async def broadcast_card_deleted(self, storyboard_id: int, card_id: int, user_id: int):
        """Broadcast that a card was deleted."""
        await self.broadcast(storyboard_id, {
            "type": "card_deleted",
            "card_id": card_id,
            "user_id": user_id
        })

    async def broadcast_card_reordered(
        self,
        storyboard_id: int,
        card_id: int,
        new_position: int,
        user_id: int
    ):
        """Broadcast that a card was reordered."""
        await self.broadcast(storyboard_id, {
            "type": "card_reordered",
            "card_id": card_id,
            "new_position": new_position,
            "user_id": user_id
        })

    async def broadcast_scene_created(self, storyboard_id: int, scene: dict, user_id: int):
        """Broadcast that a new scene was created."""
        await self.broadcast(storyboard_id, {
            "type": "scene_created",
            "scene": scene,
            "user_id": user_id
        })

    async def broadcast_scene_deleted(self, storyboard_id: int, scene_id: int, user_id: int):
        """Broadcast that a scene was deleted (including all its shots)."""
        await self.broadcast(storyboard_id, {
            "type": "scene_deleted",
            "scene_id": scene_id,
            "user_id": user_id
        })

    async def broadcast_scenes_reordered(
        self,
        storyboard_id: int,
        scene_order: list,
        user_id: int
    ):
        """Broadcast that scenes were reordered."""
        await self.broadcast(storyboard_id, {
            "type": "scenes_reordered",
            "scene_order": scene_order,
            "user_id": user_id
        })

    async def broadcast_shot_moved(
        self,
        storyboard_id: int,
        shot_id: int,
        from_scene_id: int,
        to_scene_id: int,
        new_position: int,
        user_id: int
    ):
        """Broadcast that a shot was moved to a different scene."""
        await self.broadcast(storyboard_id, {
            "type": "shot_moved",
            "shot_id": shot_id,
            "from_scene_id": from_scene_id,
            "to_scene_id": to_scene_id,
            "new_position": new_position,
            "user_id": user_id
        })

    def get_active_user_count(self, storyboard_id: int) -> int:
        """Get the number of active users in a storyboard room."""
        if storyboard_id in self.active_connections:
            return len(self.active_connections[storyboard_id])
        return 0


class TeleprompterManager:
    """Manages WebSocket connections for teleprompter remote control."""

    def __init__(self):
        # Maps storyboard_id -> set of active teleprompter WebSocket connections
        self.active_connections: Dict[int, Set[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, storyboard_id: int, user_id: int):
        """Accept a teleprompter WebSocket connection."""
        await websocket.accept()

        if storyboard_id not in self.active_connections:
            self.active_connections[storyboard_id] = set()

        self.active_connections[storyboard_id].add(websocket)
        logger.info(f"Teleprompter: User {user_id} connected to storyboard {storyboard_id}")

        # Notify all clients of the new connection count
        await self.broadcast_connection_count(storyboard_id)

    def disconnect(self, websocket: WebSocket, storyboard_id: int, user_id: int):
        """Remove a teleprompter WebSocket connection."""
        if storyboard_id in self.active_connections:
            self.active_connections[storyboard_id].discard(websocket)

            if not self.active_connections[storyboard_id]:
                del self.active_connections[storyboard_id]

        logger.info(f"Teleprompter: User {user_id} disconnected from storyboard {storyboard_id}")

    async def broadcast(
        self,
        storyboard_id: int,
        message: dict,
        exclude: WebSocket = None
    ):
        """Broadcast a message to all teleprompter connections."""
        if storyboard_id not in self.active_connections:
            return

        disconnected = set()
        message_json = json.dumps(message)

        for connection in self.active_connections[storyboard_id]:
            if connection == exclude:
                continue
            try:
                await connection.send_text(message_json)
            except Exception as e:
                logger.warning(f"Teleprompter broadcast failed: {e}")
                disconnected.add(connection)

        for conn in disconnected:
            self.active_connections[storyboard_id].discard(conn)

    async def broadcast_connection_count(self, storyboard_id: int):
        """Broadcast the current connection count to all clients."""
        count = self.get_connection_count(storyboard_id)
        await self.broadcast(storyboard_id, {
            "type": "connection_count",
            "count": count
        })

    async def broadcast_control(
        self,
        storyboard_id: int,
        control_type: str,
        value: any,
        user_id: int,
        exclude: WebSocket = None
    ):
        """Broadcast a teleprompter control change."""
        await self.broadcast(storyboard_id, {
            "type": "teleprompter_control",
            "control": control_type,
            "value": value,
            "user_id": user_id
        }, exclude=exclude)

    def get_connection_count(self, storyboard_id: int) -> int:
        """Get the number of connected teleprompter clients."""
        if storyboard_id in self.active_connections:
            return len(self.active_connections[storyboard_id])
        return 0


# Global connection manager instance
manager = ConnectionManager()
teleprompter_manager = TeleprompterManager()
