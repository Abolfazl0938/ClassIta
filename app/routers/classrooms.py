import secrets
import string
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List

from ..database import get_db
from ..models import Classroom, ClassEnrollment, User
from ..schemas import (
    ClassroomCreate,
    ClassroomResponse,
    ClassroomJoin,
    EnrollmentResponse,
)

router = APIRouter(prefix="/api/classrooms", tags=["Classrooms"])


def generate_unique_join_code(db: Session, length: int = 6) -> str:
    """تولید کد دعوت خوانا و غیرتکراری"""
    chars = string.ascii_uppercase + string.digits
    # حذف حروفی مثل O و 0 که ممکن است اشتباه خوانده شوند
    chars = chars.replace("O", "").replace("0", "").replace("I", "").replace("1", "")

    for _ in range(10):
        code = "".join(secrets.choice(chars) for _ in range(length))
        exists = db.query(Classroom).filter(Classroom.join_code == code).first()
        if not exists:
            return code
    raise HTTPException(status_code=500, detail="خطا در تولید کد یکتای کلاس")


@router.post("/", response_model=ClassroomResponse, status_code=status.HTTP_201_CREATED)
def create_classroom(payload: ClassroomCreate, db: Session = Depends(get_db)):
    """ایجاد کلاس درس جدید توسط استاد"""
    teacher = db.query(User).filter(User.id == payload.teacher_id).first()
    if not teacher:
        raise HTTPException(status_code=404, detail="کاربر استاد یافت نشد")

    # اگر کاربر قبلاً به عنوان استاد علامت نخورده، نقشش را استاد می‌کنیم
    if not teacher.is_teacher:
        teacher.is_teacher = True
        db.commit()

    code = generate_unique_join_code(db)
    classroom = Classroom(
        title=payload.title,
        description=payload.description,
        join_code=code,
        teacher_id=teacher.id,
        is_active=True,
    )
    db.add(classroom)
    db.commit()
    db.refresh(classroom)
    return classroom


@router.get("/teacher/{teacher_id}", response_model=List[ClassroomResponse])
def get_teacher_classrooms(teacher_id: int, db: Session = Depends(get_db)):
    """دریافت لیست کلاس‌هایی که یک استاد ساخته است"""
    return db.query(Classroom).filter(Classroom.teacher_id == teacher_id).all()


@router.post(
    "/join", response_model=EnrollmentResponse, status_code=status.HTTP_201_CREATED
)
def join_classroom(payload: ClassroomJoin, db: Session = Depends(get_db)):
    """عضویت دانش‌آموز در کلاس از طریق کد دعوت"""
    user = db.query(User).filter(User.id == payload.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="کاربر یافت نشد")

    classroom = (
        db.query(Classroom)
        .filter(
            Classroom.join_code == payload.join_code.strip().upper(),
            Classroom.is_active == True,
        )
        .first()
    )

    if not classroom:
        raise HTTPException(
            status_code=404, detail="کلاسی با این کد دعوت یافت نشد یا غیرفعال است"
        )

    # بررسی عدم عضویت قبلی
    existing = (
        db.query(ClassEnrollment)
        .filter(
            ClassEnrollment.user_id == user.id,
            ClassEnrollment.classroom_id == classroom.id,
        )
        .first()
    )

    if existing:
        raise HTTPException(
            status_code=400, detail="شما پیش‌تر در این کلاس عضو شده‌اید"
        )

    enrollment = ClassEnrollment(user_id=user.id, classroom_id=classroom.id)
    db.add(enrollment)
    db.commit()
    db.refresh(enrollment)
    return enrollment


@router.get("/student/{user_id}", response_model=List[EnrollmentResponse])
def get_student_classrooms(user_id: int, db: Session = Depends(get_db)):
    """دریافت لیست کلاس‌هایی که یک کاربر در آن‌ها عضو است"""
    return db.query(ClassEnrollment).filter(ClassEnrollment.user_id == user_id).all()
