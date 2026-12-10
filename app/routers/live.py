# app/routers/live.py
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from typing import Dict, List
import json
from datetime import datetime

router = APIRouter(prefix="/ws", tags=["Live Classroom"])


class ConnectionManager:
    def __init__(self):
        # ساختار: { classroom_id: [ { "ws": WebSocket, "user_id": int, "name": str, "role": str } ] }
        self.active_rooms: Dict[int, List[dict]] = {}

    async def connect(
        self,
        classroom_id: int,
        websocket: WebSocket,
        user_id: int,
        user_name: str,
        role: str,
    ):
        await websocket.accept()
        if classroom_id not in self.active_rooms:
            self.active_rooms[classroom_id] = []

        self.active_rooms[classroom_id].append(
            {"ws": websocket, "user_id": user_id, "name": user_name, "role": role}
        )

        # ارسال پیام اعلام ورود به سایر حاضرین
        await self.broadcast(
            classroom_id,
            {
                "type": "system",
                "message": f"«{user_name}» وارد کلاس شد.",
                "online_users": self.get_online_users(classroom_id),
            },
        )

    def disconnect(self, classroom_id: int, websocket: WebSocket):
        if classroom_id in self.active_rooms:
            user_info = next(
                (u for u in self.active_rooms[classroom_id] if u["ws"] == websocket),
                None,
            )
            self.active_rooms[classroom_id] = [
                u for u in self.active_rooms[classroom_id] if u["ws"] != websocket
            ]

            if not self.active_rooms[classroom_id]:
                del self.active_rooms[classroom_id]
            return user_info
        return None

    def get_online_users(self, classroom_id: int) -> List[dict]:
        if classroom_id not in self.active_rooms:
            return []
        # برگرداندن لیست یونیک کاربران آنلاین
        users = []
        seen = set()
        for item in self.active_rooms[classroom_id]:
            if item["user_id"] not in seen:
                seen.add(item["user_id"])
                users.append(
                    {"id": item["user_id"], "name": item["name"], "role": item["role"]}
                )
        return users

    async def broadcast(self, classroom_id: int, data: dict):
        if classroom_id in self.active_rooms:
            message_text = json.dumps(data, ensure_ascii=False)
            for connection in self.active_rooms[classroom_id]:
                try:
                    await connection["ws"].send_text(message_text)
                except Exception:
                    pass


manager = ConnectionManager()


@router.websocket("/class/{classroom_id}")
async def websocket_classroom_endpoint(
    websocket: WebSocket,
    classroom_id: int,
    user_id: int,
    name: str,
    role: str = "student",
):
    await manager.connect(classroom_id, websocket, user_id, name, role)
    try:
        while True:
            raw_data = await websocket.receive_text()
            data = json.loads(raw_data)
            msg_type = data.get("type", "chat")

            if msg_type == "chat":
                # پیام متنی چت کلاسی
                await manager.broadcast(
                    classroom_id,
                    {
                        "type": "chat",
                        "sender_id": user_id,
                        "sender_name": name,
                        "role": role,
                        "message": data.get("message", ""),
                        "time": datetime.now().strftime("%H:%M"),
                    },
                )
            elif msg_type == "raise_hand":
                # اجازه صحبت / اجازه سوال
                await manager.broadcast(
                    classroom_id,
                    {"type": "alert", "message": f"✋ {name} دست خود را بلند کرد."},
                )
    except WebSocketDisconnect:
        left_user = manager.disconnect(classroom_id, websocket)
        if left_user:
            await manager.broadcast(
                classroom_id,
                {
                    "type": "system",
                    "message": f"«{left_user['name']}» از کلاس خارج شد.",
                    "online_users": manager.get_online_users(classroom_id),
                },
            )
