# app/routers/attendance.py

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from datetime import datetime
from typing import List

from app.database import get_db
from app.models import AttendanceRecord, User

router = APIRouter(prefix="/api/attendance", tags=["Attendance"])


def format_duration(seconds: int) -> str:
    """تبدیل ثانیه به نمایش زیبا دقیقه و ثانیه"""
    mins = seconds // 60
    secs = seconds % 60
    if mins > 0:
        return f"{mins} دقیقه و {secs} ثانیه"
    return f"{secs} ثانیه"


@router.post("/heartbeat")
def attendance_heartbeat(
    classroom_id: int = Query(...),
    user_id: int = Query(...),
    is_focused: bool = Query(...),
    db: Session = Depends(get_db),
):
    """
    دریافت پالس ۵ ثانیه‌ای از مرورگر کاربر و افزایش زمان مفید یا غیرمفید
    """
    record = (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.classroom_id == classroom_id,
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.left_at == None,
        )
        .order_by(AttendanceRecord.id.desc())
        .first()
    )

    now = datetime.utcnow()

    # اگر رکوردی هنوز ایجاد نشده بود، رکورد ورود جدید بساز
    if not record:
        record = AttendanceRecord(
            classroom_id=classroom_id,
            user_id=user_id,
            joined_at=now,
            last_seen=now,
            active_seconds=5 if is_focused else 0,
            idle_seconds=0 if is_focused else 5,
        )
        db.add(record)
    else:
        # افزایش ۵ ثانیه بر اساس وضعیت فوکوس تب
        if is_focused:
            record.active_seconds = (record.active_seconds or 0) + 5
        else:
            record.idle_seconds = (record.idle_seconds or 0) + 5

        record.last_seen = now

    db.commit()
    return {"status": "ok"}


@router.post("/leave")
def attendance_leave(
    classroom_id: int = Query(...),
    user_id: int = Query(...),
    db: Session = Depends(get_db),
):
    """
    ثبت خروج کاربر هنگام بستن صفحه
    """
    record = (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.classroom_id == classroom_id,
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.left_at == None,
        )
        .order_by(AttendanceRecord.id.desc())
        .first()
    )

    if record:
        record.left_at = datetime.utcnow()
        db.commit()

    return {"status": "left"}


@router.get("/report/{classroom_id}")
def get_classroom_attendance_report(classroom_id: int, db: Session = Depends(get_db)):
    """
    گزارش زنده و جامع حضور و غیاب برای نمایش در مودال استاد
    """
    records = (
        db.query(AttendanceRecord)
        .filter(AttendanceRecord.classroom_id == classroom_id)
        .all()
    )

    now = datetime.utcnow()
    report = []

    for r in records:
        user = db.query(User).filter(User.id == r.user_id).first()
        name = user.display_name if user else f"کاربر {r.user_id}"

        # اگر کاربر در ۱۲ ثانیه گذشته پالس فرستاده باشد، آنلاین محسوب می‌شود
        is_online = False
        if r.left_at is None and r.last_seen:
            time_diff = (now - r.last_seen).total_seconds()
            if time_diff <= 12:
                is_online = True

        active = r.active_seconds or 0
        idle = r.idle_seconds or 0
        total = active + idle

        # درصد تمرکز و مشارکت مفید
        efficiency = round((active / total * 100)) if total > 0 else 0

        status_text = (
            "آنلاین در کلاس"
            if is_online
            else (f"خروج در {r.left_at.strftime('%H:%M')}" if r.left_at else "آفلاین")
        )

        report.append(
            {
                "user_id": r.user_id,
                "name": name,
                "joined_at": r.joined_at.strftime("%H:%M:%S") if r.joined_at else "--",
                "is_online": is_online,
                "status_text": status_text,
                "active_seconds": active,
                "idle_seconds": idle,
                "active_formatted": format_duration(active),
                "idle_formatted": format_duration(idle),
                "efficiency_percentage": efficiency,
            }
        )

    return report
