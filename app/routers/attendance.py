# app/routers/attendance.py

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session
from datetime import datetime
from typing import Dict, Any, List
import io

from app.database import get_db
from app.models import AttendanceRecord, User, Classroom

router = APIRouter(prefix="/api/attendance", tags=["Attendance"])


def format_duration(seconds: int) -> str:
    """تبدیل ثانیه به نمایش زیبا دقیقه و ثانیه"""
    seconds = max(0, int(seconds))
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
    ثبت یا افزایش پالس ۵ ثانیه‌ای حضور کاربر در کلاس
    """
    now = datetime.utcnow()
    classroom = db.query(Classroom).filter(Classroom.id == classroom_id).first()
    if not classroom:
        raise HTTPException(status_code=404, detail="کلاس پیدا نشد")

    # پیدا کردن آخرین رکورد باز کاربر در این کلاس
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
    ثبت خروج کاربر هنگام ترک کلاس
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


def calculate_aggregated_attendance(classroom_id: int, db: Session) -> Dict[str, Any]:
    """
    محاسبه و تجمیع داده‌های حضور و غیاب هوشمند بدون قطعه‌قطعه شدن سوابق
    """
    classroom = db.query(Classroom).filter(Classroom.id == classroom_id).first()
    if not classroom:
        raise HTTPException(status_code=404, detail="کلاس یافت نشد")

    records = (
        db.query(AttendanceRecord)
        .filter(AttendanceRecord.classroom_id == classroom_id)
        .all()
    )

    now = datetime.utcnow()

    # محاسبه مدت کل کلاس بر اساس زمان آغاز کلاس یا نخستین ورود
    first_event = (
        classroom.created_at
        if hasattr(classroom, "created_at") and classroom.created_at
        else None
    )
    if records:
        record_starts = [r.joined_at for r in records if r.joined_at]
        if record_starts:
            min_record_start = min(record_starts)
            if not first_event or min_record_start < first_event:
                first_event = min_record_start

    total_class_seconds = int((now - first_event).total_seconds()) if first_event else 1
    total_class_seconds = max(
        60, total_class_seconds
    )  # حداقل ۱ دقیقه برای جلوگیری از تقسیم بر صفر

    # تجمیع رکوردهای مجزا به تفکیک user_id
    users_data: Dict[int, Dict[str, Any]] = {}
    teacher_id = classroom.teacher_id

    for r in records:
        # حذف استاد از فهرست ارزیابی دانش‌آموزان
        if r.user_id == teacher_id:
            continue

        if r.user_id not in users_data:
            user = db.query(User).filter(User.id == r.user_id).first()
            if user:
                name = (
                    user.display_name
                    or f"{user.first_name or ''} {user.last_name or ''}".strip()
                    or user.username
                )
            else:
                name = f"دانش‌آموز #{r.user_id}"

            users_data[r.user_id] = {
                "user_id": r.user_id,
                "name": name,
                "first_joined": r.joined_at,
                "last_seen": r.last_seen,
                "active_seconds": 0,
                "idle_seconds": 0,
                "is_online": False,
            }

        data = users_data[r.user_id]
        data["active_seconds"] += r.active_seconds or 0
        data["idle_seconds"] += r.idle_seconds or 0

        if r.joined_at and (
            not data["first_joined"] or r.joined_at < data["first_joined"]
        ):
            data["first_joined"] = r.joined_at

        if r.last_seen and (not data["last_seen"] or r.last_seen > data["last_seen"]):
            data["last_seen"] = r.last_seen

        # اگر در ۱۲ ثانیه گذشته آخرین رکورد فعال پالس فرستاده باشد، کاربر آنلاین است
        if r.left_at is None and r.last_seen:
            if (now - r.last_seen).total_seconds() <= 12:
                data["is_online"] = True

    attendance_list = []
    half_class_time = total_class_seconds / 2.0

    for uid, data in users_data.items():
        active = data["active_seconds"]
        idle = data["idle_seconds"]
        total_time = active + idle

        # درصد تمرکز (نسبت مفید به کل حضور فرد)
        focus_ratio = round((active / total_time * 100)) if total_time > 0 else 0

        # درصد حضور مفید نسبت به کل مدت کلاس
        class_presence_pct = (
            round((active / total_class_seconds * 100))
            if total_class_seconds > 0
            else 0
        )

        # شرط هوشمند حضور: زمان مفید فرد > نصف کل زمان کلاس
        is_officially_present = active >= half_class_time

        attendance_list.append(
            {
                "user_id": uid,
                "name": data["name"],
                "is_online": data["is_online"],
                "status_text": "آنلاین در کلاس" if data["is_online"] else "آفلاین",
                "active_seconds": active,
                "idle_seconds": idle,
                "useful_duration_minutes": round(active / 60, 1),
                "idle_duration_minutes": round(idle / 60, 1),
                "active_formatted": format_duration(active),
                "idle_formatted": format_duration(idle),
                "focus_ratio": focus_ratio,
                "class_presence_pct": class_presence_pct,
                "is_officially_present": is_officially_present,
                "official_status": (
                    "حاضر (تأییدشده)" if is_officially_present else "غایب (کسری حضور)"
                ),
            }
        )

    return {
        "classroom_id": classroom_id,
        "classroom_title": classroom.title,
        "total_class_seconds": total_class_seconds,
        "total_class_formatted": format_duration(total_class_seconds),
        "students": attendance_list,
    }


@router.get("/report/{classroom_id}")
def get_classroom_attendance_report(classroom_id: int, db: Session = Depends(get_db)):
    """
    دریافت گزارش تجمیعی حضور و غیاب برای جدول فرانت‌اند
    """
    data = calculate_aggregated_attendance(classroom_id, db)
    return data


@router.get("/report/{classroom_id}/pdf")
def download_attendance_pdf(classroom_id: int, db: Session = Depends(get_db)):
    """
    تولید فایل گزارش رسمی و استاندارد PDF حضور و غیاب کلاس
    """
    data = calculate_aggregated_attendance(classroom_id, db)

    html_content = f"""
    <!DOCTYPE html>
    <html lang="fa" dir="rtl">
    <head>
        <meta charset="UTF-8">
        <title>گزارش حضور و غیاب - {data['classroom_title']}</title>
        <style>
            @page {{ size: A4; margin: 15mm; }}
            body {{ font-family: 'Vazirmatn', Tahoma, sans-serif; direction: rtl; color: #1e293b; background: #fff; margin: 0; padding: 20px; }}
            .header {{ text-align: center; border-bottom: 2px solid #2563eb; padding-bottom: 12px; margin-bottom: 20px; }}
            .header h1 {{ margin: 0 0 6px 0; font-size: 20px; color: #1e3a8a; }}
            .header p {{ margin: 4px 0; font-size: 12px; color: #64748b; }}
            .stats-bar {{ display: flex; justify-content: space-around; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; margin-bottom: 20px; font-size: 13px; }}
            table {{ width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }}
            th {{ background: #2563eb; color: #ffffff; padding: 10px; border: 1px solid #cbd5e1; text-align: center; }}
            td {{ padding: 8px 10px; border: 1px solid #cbd5e1; text-align: center; }}
            tr:nth-child(even) {{ background: #f8fafc; }}
            .badge-present {{ background: #dcfce7; color: #15803d; font-weight: bold; padding: 4px 8px; border-radius: 6px; }}
            .badge-absent {{ background: #fee2e2; color: #b91c1c; font-weight: bold; padding: 4px 8px; border-radius: 6px; }}
            .footer {{ margin-top: 30px; text-align: left; font-size: 11px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 10px; }}
        </style>
    </head>
    <body onload="window.print()">
        <div class="header">
            <h1>سامانه کلاسیتا - گزارش رسمی پایش و حضور و غیاب</h1>
            <p>نام کلاس: <strong>{data['classroom_title']}</strong> | شناسه کلاس: {data['classroom_id']}</p>
            <p>تاریخ و ساعت گزارش: {datetime.now().strftime('%Y-%m-%d %H:%M')}</p>
        </div>

        <div class="stats-bar">
            <div>مدت زمان کل کلاس: <strong>{data['total_class_formatted']}</strong></div>
            <div>معیار قبولی حضور: <strong>بیش از ۵۰٪ زمان کل کلاس</strong></div>
            <div>تعداد کل دانش‌آموزان ثبت‌شده: <strong>{len(data['students'])} نفر</strong></div>
        </div>

        <table>
            <thead>
                <tr>
                    <th>ردیف</th>
                    <th>نام دانش‌آموز</th>
                    <th>زمان حضور مفید</th>
                    <th>زمان غیرمفید / غیبت</th>
                    <th>درصد مشارکت در کل کلاس</th>
                    <th>وضعیت نهایی</th>
                </tr>
            </thead>
            <tbody>
    """

    for idx, s in enumerate(data["students"], start=1):
        badge_class = "badge-present" if s["is_officially_present"] else "badge-absent"
        html_content += f"""
                <tr>
                    <td>{idx}</td>
                    <td style="font-weight: bold; text-align: right; padding-right: 15px;">{s['name']}</td>
                    <td style="color: #16a34a; font-weight: bold;">{s['active_formatted']}</td>
                    <td style="color: #dc2626;">{s['idle_formatted']}</td>
                    <td>{s['class_presence_pct']}%</td>
                    <td><span class="{badge_class}">{s['official_status']}</span></td>
                </tr>
        """

    if not data["students"]:
        html_content += """<tr><td colspan="6" style="padding: 20px; color: #94a3b8;">هیچ داده حضوری برای دانش‌آموزان این کلاس ثبت نشده است.</td></tr>"""

    html_content += f"""
            </tbody>
        </table>
        <div class="footer">
            تأیید شده توسط سامانه پایش هوشمند کلاسیتا • گزارش آماده برای چاپ و ذخیره با فرمت PDF
        </div>
    </body>
    </html>
    """
    return Response(content=html_content, media_type="text/html; charset=utf-8")
