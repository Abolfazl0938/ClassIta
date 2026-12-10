# app/routers/live.py
from datetime import datetime
import json
from typing import Dict, List, Optional, Set
from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

router = APIRouter(prefix="", tags=["Live Classroom"])


class AttendanceTracker:

    def __init__(self):
        # ساختار: { classroom_id: { user_id: { "name": str, "role": str, "useful_seconds": int, "idle_seconds": int, "is_online": bool, "last_seen": datetime } } }
        self.attendance_data: Dict[int, Dict[int, dict]] = {}

    def record_heartbeat(
        self,
        classroom_id: int,
        user_id: int,
        user_name: str,
        role: str,
        is_focused: bool,
    ):
        if classroom_id not in self.attendance_data:
            self.attendance_data[classroom_id] = {}

        room_att = self.attendance_data[classroom_id]
        if user_id not in room_att:
            room_att[user_id] = {
                "name": user_name,
                "role": role,
                "useful_seconds": 0,
                "idle_seconds": 0,
                "is_online": True,
                "last_seen": datetime.now(),
            }

        user_stat = room_att[user_id]
        user_stat["is_online"] = True
        user_stat["last_seen"] = datetime.now()

        # هر درخواست هارت‌بیت هر ۵ ثانیه یک‌بار فرستاده می‌شود
        if is_focused:
            user_stat["useful_seconds"] += 5
        else:
            user_stat["idle_seconds"] += 5

    def set_user_offline(self, classroom_id: int, user_id: int):
        if (
            classroom_id in self.attendance_data
            and user_id in self.attendance_data[classroom_id]
        ):
            self.attendance_data[classroom_id][user_id]["is_online"] = False

    def get_report(self, classroom_id: int) -> List[dict]:
        if classroom_id not in self.attendance_data:
            return []

        report = []
        for uid, stat in self.attendance_data[classroom_id].items():
            useful_min = round(stat["useful_seconds"] / 60, 1)
            idle_min = round(stat["idle_seconds"] / 60, 1)
            total_sec = stat["useful_seconds"] + stat["idle_seconds"]

            if total_sec > 0:
                focus_ratio = round((stat["useful_seconds"] / total_sec) * 100)
            else:
                focus_ratio = 100

            report.append(
                {
                    "user_id": uid,
                    "user_name": stat["name"],
                    "role": stat["role"],
                    "is_online": stat["is_online"],
                    "useful_duration_minutes": useful_min,
                    "idle_duration_minutes": idle_min,
                    "focus_ratio": focus_ratio,
                }
            )
        return report


class ConnectionManager:

    def __init__(self):
        # ساختار: { classroom_id: [ { "ws": WebSocket, "user_id": int, "name": str, "role": str } ] }
        self.active_rooms: Dict[int, List[dict]] = {}
        # نگهداری شناسه کاربرانی که مجوز پخش دارند: { classroom_id: set(user_id) }
        self.room_permissions: Dict[int, Set[int]] = {}

    def is_user_allowed_to_broadcast(
        self, classroom_id: int, user_id: int, role: str
    ) -> bool:
        if role == "teacher":
            return True
        allowed_set = self.room_permissions.get(classroom_id, set())
        return user_id in allowed_set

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
        if classroom_id not in self.room_permissions:
            self.room_permissions[classroom_id] = set()

        self.active_rooms[classroom_id].append(
            {
                "ws": websocket,
                "user_id": user_id,
                "name": user_name,
                "role": role,
            }
        )

        can_broadcast = self.is_user_allowed_to_broadcast(classroom_id, user_id, role)

        # ارسال وضعیت اولیه به شخص متصل‌شده
        await websocket.send_text(
            json.dumps(
                {
                    "type": "init_state",
                    "can_broadcast": can_broadcast,
                    "online_users": self.get_online_users(classroom_id),
                },
                ensure_ascii=False,
            )
        )

        # اطلاع‌رسانی به کل کلاس
        await self.broadcast(
            classroom_id,
            {
                "type": "system",
                "message": f"«{user_name}» وارد کلاس شد.",
                "online_users": self.get_online_users(classroom_id),
            },
            exclude_ws=websocket,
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
                self.room_permissions.pop(classroom_id, None)
            return user_info
        return None

    def get_online_users(self, classroom_id: int) -> List[dict]:
        if classroom_id not in self.active_rooms:
            return []
        users = []
        seen = set()
        for item in self.active_rooms[classroom_id]:
            if item["user_id"] not in seen:
                seen.add(item["user_id"])
                can_broadcast = self.is_user_allowed_to_broadcast(
                    classroom_id, item["user_id"], item["role"]
                )
                users.append(
                    {
                        "id": item["user_id"],
                        "name": item["name"],
                        "role": item["role"],
                        "can_broadcast": can_broadcast,
                    }
                )
        return users

    def set_broadcast_permission(
        self, classroom_id: int, target_user_id: int, allow: bool
    ):
        if classroom_id not in self.room_permissions:
            self.room_permissions[classroom_id] = set()

        if allow:
            self.room_permissions[classroom_id].add(target_user_id)
        else:
            self.room_permissions[classroom_id].discard(target_user_id)

    async def send_personal(self, classroom_id: int, target_user_id: int, data: dict):
        if classroom_id in self.active_rooms:
            message_text = json.dumps(data, ensure_ascii=False)
            for item in self.active_rooms[classroom_id]:
                if item["user_id"] == target_user_id:
                    try:
                        await item["ws"].send_text(message_text)
                    except Exception:
                        pass

    async def broadcast(
        self,
        classroom_id: int,
        data: dict,
        exclude_ws: Optional[WebSocket] = None,
    ):
        if classroom_id in self.active_rooms:
            message_text = json.dumps(data, ensure_ascii=False)
            for connection in self.active_rooms[classroom_id]:
                if exclude_ws is not None and connection["ws"] == exclude_ws:
                    continue
                try:
                    await connection["ws"].send_text(message_text)
                except Exception:
                    pass


manager = ConnectionManager()
tracker = AttendanceTracker()


# ==================== وب‌سوکت کلاس ====================
@router.websocket("/ws/class/{classroom_id}")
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
                await manager.broadcast(
                    classroom_id,
                    {
                        "type": "alert",
                        "message": f"✋ {name} دست خود را برای صحبت بلند کرد.",
                    },
                )
            elif msg_type == "grant_broadcast" and role == "teacher":
                target_user_id = int(data.get("target_user_id"))
                manager.set_broadcast_permission(classroom_id, target_user_id, True)

                # اطلاع به شخص شاگرد
                await manager.send_personal(
                    classroom_id,
                    target_user_id,
                    {
                        "type": "permission_granted",
                        "message": "استاد اجازه پخش صوت و تصویر را به شما داد.",
                    },
                )
                # بروزرسانی لیست همه کاربران
                await manager.broadcast(
                    classroom_id,
                    {
                        "type": "system",
                        "message": "استاد اجازه صحبت را به یکی از شاگردان داد.",
                        "online_users": manager.get_online_users(classroom_id),
                    },
                )
            elif msg_type == "revoke_broadcast" and role == "teacher":
                target_user_id = int(data.get("target_user_id"))
                manager.set_broadcast_permission(classroom_id, target_user_id, False)

                # اطلاع به شخص شاگرد برای قطع فوری دوربین و میکروفون
                await manager.send_personal(
                    classroom_id,
                    target_user_id,
                    {
                        "type": "permission_revoked",
                        "message": "اجازه پخش صوت و تصویر شما لغو شد.",
                    },
                )
                # قطع استریم شاگرد در کل کلاس
                await manager.broadcast(
                    classroom_id,
                    {
                        "type": "stream_stopped",
                        "user_id": target_user_id,
                    },
                )
                # بروزرسانی لیست حاضرین
                await manager.broadcast(
                    classroom_id,
                    {
                        "type": "system",
                        "message": "اجازه صحبت شاگرد پایان یافت.",
                        "online_users": manager.get_online_users(classroom_id),
                    },
                )
            elif msg_type == "stop_broadcast_self":
                # خود کاربر استریم خودش را متوقف کرد
                await manager.broadcast(
                    classroom_id,
                    {
                        "type": "stream_stopped",
                        "user_id": user_id,
                    },
                    exclude_ws=websocket,
                )
            # رله سیگنالینگ WebRTC با کمترین تأخیر
            elif msg_type in ["webrtc_offer", "webrtc_answer", "webrtc_ice"]:
                if (
                    role != "teacher"
                    and not manager.is_user_allowed_to_broadcast(
                        classroom_id, user_id, role
                    )
                    and msg_type == "webrtc_offer"
                ):
                    continue

                target_id = data.get("target_id")
                payload = {
                    "type": msg_type,
                    "sender_id": user_id,
                    "sender_name": name,
                    "role": role,
                    "data": data.get("data"),
                }
                if target_id is not None:
                    await manager.send_personal(classroom_id, int(target_id), payload)
                else:
                    await manager.broadcast(classroom_id, payload, exclude_ws=websocket)

    except WebSocketDisconnect:
        left_user = manager.disconnect(classroom_id, websocket)
        if left_user:
            tracker.set_user_offline(classroom_id, left_user["user_id"])
            await manager.broadcast(
                classroom_id,
                {
                    "type": "system",
                    "message": f"«{left_user['name']}» از کلاس خارج شد.",
                    "online_users": manager.get_online_users(classroom_id),
                },
            )
            await manager.broadcast(
                classroom_id,
                {
                    "type": "stream_stopped",
                    "user_id": left_user["user_id"],
                },
            )


# ==================== اندپوینت‌های پایش حضور و غیاب هوشمند ====================
@router.post("/api/attendance/heartbeat")
async def attendance_heartbeat(
    classroom_id: int = Query(...),
    user_id: int = Query(...),
    user_name: str = Query("دانش‌آموز"),
    role: str = Query("student"),
    is_focused: bool = Query(True),
):
    tracker.record_heartbeat(classroom_id, user_id, user_name, role, is_focused)
    return {"status": "ok"}


@router.get("/api/attendance/report/{classroom_id}")
async def attendance_report(classroom_id: int):
    return tracker.get_report(classroom_id)
