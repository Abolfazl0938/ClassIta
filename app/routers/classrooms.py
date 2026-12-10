import secrets
import string
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import AttendanceRecord, Classroom, ClassEnrollment, User
from ..schemas import (
    ClassroomCreate,
    ClassroomJoin,
    ClassroomResponse,
    EnrollmentResponse,
    StudentInfo,
)

router = APIRouter(prefix="/api/classrooms", tags=["Classrooms"])


def generate_unique_join_code(db: Session, length: int = 6) -> str:
    """تولید کد دعوت ۶ کاراکتری خوانا بدون حروف مبهم."""
    chars = string.ascii_uppercase + string.digits
    chars = chars.replace("O", "").replace("0", "").replace("I", "").replace("1", "")

    for _ in range(10):
        code = "".join(secrets.choice(chars) for _ in range(length))
        exists = db.query(Classroom).filter(Classroom.join_code == code).first()
        if not exists:
            return code

    raise HTTPException(status_code=500, detail="خطا در تولید کد یکتای کلاس")


@router.post("/", response_model=ClassroomResponse, status_code=status.HTTP_201_CREATED)
def create_classroom(payload: ClassroomCreate, db: Session = Depends(get_db)):
    """ایجاد کلاس درس توسط کاربر."""
    teacher = db.query(User).filter(User.id == payload.teacher_id).first()
    if not teacher:
        raise HTTPException(status_code=404, detail="کاربر ایجادکننده یافت نشد")

    code = generate_unique_join_code(db)
    classroom = Classroom(
        title=payload.title,
        description=payload.description,
        join_code=code,
        teacher_id=teacher.id,
        is_active=True,
    )

    try:
        db.add(classroom)
        db.commit()
        db.refresh(classroom)
        return classroom
    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail="خطا در ایجاد کلاس",
        )


@router.get("/teacher/{teacher_id}", response_model=List[ClassroomResponse])
def get_teacher_classrooms(teacher_id: int, db: Session = Depends(get_db)):
    """دریافت کلاس‌هایی که این مدرس ساخته است."""
    return db.query(Classroom).filter(Classroom.teacher_id == teacher_id).all()


@router.delete("/{classroom_id}", status_code=status.HTTP_200_OK)
def delete_classroom(
    classroom_id: int,
    teacher_id: int,
    db: Session = Depends(get_db),
):
    """حذف کلاس و رکوردهای حضور و عضویت وابسته به همان شناسهٔ کلاس."""
    classroom = db.query(Classroom).filter(Classroom.id == classroom_id).first()

    if not classroom:
        raise HTTPException(status_code=404, detail="کلاس یافت نشد")

    if classroom.teacher_id != teacher_id:
        raise HTTPException(
            status_code=403,
            detail="فقط استاد سازنده کلاس امکان حذف آن را دارد",
        )

    try:
        # حذف مستقیم وابستگی‌ها با شناسهٔ همین کلاس
        db.query(AttendanceRecord).filter(
            AttendanceRecord.classroom_id == classroom.id
        ).delete(synchronize_session=False)

        db.query(ClassEnrollment).filter(
            ClassEnrollment.classroom_id == classroom.id
        ).delete(synchronize_session=False)

        # حذف خود کلاس
        db.delete(classroom)
        db.commit()

        return {"message": "کلاس و تمامی اطلاعات مرتبط با موفقیت حذف شدند"}

    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail="خطا هنگام حذف کلاس و اطلاعات وابسته",
        )


@router.get("/{classroom_id}/students", response_model=List[StudentInfo])
def get_classroom_students(classroom_id: int, db: Session = Depends(get_db)):
    """مشاهده فهرست دانش‌آموزان عضو کلاس."""
    enrollments = (
        db.query(ClassEnrollment)
        .filter(ClassEnrollment.classroom_id == classroom_id)
        .all()
    )

    students = []
    for enrollment in enrollments:
        if enrollment.user:
            students.append(
                StudentInfo(
                    id=enrollment.user.id,
                    display_name=enrollment.user.display_name,
                    joined_at=enrollment.joined_at,
                )
            )

    return students


@router.post(
    "/join",
    response_model=EnrollmentResponse,
    status_code=status.HTTP_201_CREATED,
)
def join_classroom(payload: ClassroomJoin, db: Session = Depends(get_db)):
    """عضویت شاگرد در کلاس با کد دعوت."""
    user = db.query(User).filter(User.id == payload.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="کاربر یافت نشد")

    code = payload.join_code.strip().upper()
    classroom = (
        db.query(Classroom)
        .filter(
            Classroom.join_code == code,
            Classroom.is_active.is_(True),
        )
        .first()
    )

    if not classroom:
        raise HTTPException(status_code=404, detail="کلاسی با این کد دعوت یافت نشد")

    if classroom.teacher_id == user.id:
        raise HTTPException(
            status_code=400,
            detail="شما مدرس این کلاس هستید و نیازی به عضویت مجدد ندارید",
        )

    existing = (
        db.query(ClassEnrollment)
        .filter(
            ClassEnrollment.user_id == user.id,
            ClassEnrollment.classroom_id == classroom.id,
        )
        .first()
    )

    if existing:
        raise HTTPException(status_code=400, detail="شما قبلاً در این کلاس عضو شده‌اید")

    enrollment = ClassEnrollment(
        user_id=user.id,
        classroom_id=classroom.id,
    )

    try:
        db.add(enrollment)
        db.commit()
        db.refresh(enrollment)
        return enrollment
    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail="خطا هنگام ثبت عضویت در کلاس",
        )


@router.delete("/leave/{classroom_id}", status_code=status.HTTP_200_OK)
def leave_classroom(
    classroom_id: int,
    user_id: int,
    db: Session = Depends(get_db),
):
    """ترک کلاس و لغو عضویت توسط شاگرد."""
    enrollment = (
        db.query(ClassEnrollment)
        .filter(
            ClassEnrollment.classroom_id == classroom_id,
            ClassEnrollment.user_id == user_id,
        )
        .first()
    )

    if not enrollment:
        raise HTTPException(status_code=404, detail="شما عضو این کلاس نیستید")

    try:
        db.delete(enrollment)
        db.commit()
        return {"message": "با موفقیت از کلاس خارج شدید"}
    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail="خطا هنگام خروج از کلاس",
        )


@router.get("/student/{user_id}", response_model=List[EnrollmentResponse])
def get_student_classrooms(user_id: int, db: Session = Depends(get_db)):
    """دریافت کلاس‌هایی که کاربر در آن‌ها به‌عنوان شاگرد عضو است."""
    return db.query(ClassEnrollment).filter(ClassEnrollment.user_id == user_id).all()
