from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from datetime import datetime
from .database import Base
from datetime import datetime
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Float
from app.database import Base


class AttendanceRecord(Base):
    __tablename__ = "attendance_records"

    id = Column(Integer, primary_key=True, index=True)
    classroom_id = Column(
        Integer, ForeignKey("classrooms.id", ondelete="CASCADE"), nullable=False
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    joined_at = Column(DateTime, default=datetime.utcnow)
    left_at = Column(DateTime, nullable=True)
    active_seconds = Column(Float, default=0.0)  # زمان مفید (تب فعال و در حال مشاهده)
    idle_seconds = Column(
        Float, default=0.0
    )  # زمان غیرمفید (رفتن به تب دیگر، کوچک کردن مرورگر)
    last_seen = Column(DateTime, default=datetime.utcnow)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    eitaa_id = Column(Integer, unique=True, index=True, nullable=True)
    display_name = Column(String(100), nullable=False)
    first_name = Column(String(100), nullable=True)
    last_name = Column(String(100), nullable=True)
    username = Column(String(100), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    # روابط
    created_classrooms = relationship("Classroom", back_populates="teacher")
    enrollments = relationship("ClassEnrollment", back_populates="user")


class Classroom(Base):
    __tablename__ = "classrooms"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(150), nullable=False)
    description = Column(Text, nullable=True)
    join_code = Column(String(10), unique=True, index=True, nullable=False)
    teacher_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    # روابط
    teacher = relationship("User", back_populates="created_classrooms")
    students = relationship("ClassEnrollment", back_populates="classroom")


class ClassEnrollment(Base):
    __tablename__ = "class_enrollments"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False)
    joined_at = Column(DateTime, default=datetime.utcnow)

    # روابط
    user = relationship("User", back_populates="enrollments")
    classroom = relationship("Classroom", back_populates="students")


# ==========================================
# ADDITIVE MODULE: Pro Assessment Models
# ==========================================
class Assessment(Base):
    __tablename__ = "assessments"

    id = Column(Integer, primary_key=True, index=True)
    classroom_id = Column(
        Integer, ForeignKey("classrooms.id", ondelete="CASCADE"), nullable=False
    )
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    duration_minutes = Column(Integer, default=30)  # مدت زمان آزمون به دقیقه
    is_active = Column(Boolean, default=False)  # آیا آزمون در حال حاضر باز است؟
    randomize_questions = Column(Boolean, default=True)  # رندومایزر سوالات
    created_at = Column(DateTime, default=datetime.utcnow)

    # روابط
    classroom = relationship("Classroom")
    questions = relationship(
        "Question", back_populates="assessment", cascade="all, delete-orphan"
    )
    submissions = relationship(
        "AssessmentSubmission",
        back_populates="assessment",
        cascade="all, delete-orphan",
    )


class Question(Base):
    __tablename__ = "assessment_questions"

    id = Column(Integer, primary_key=True, index=True)
    assessment_id = Column(
        Integer, ForeignKey("assessments.id", ondelete="CASCADE"), nullable=False
    )
    question_type = Column(
        String(50), nullable=False
    )  # mcq (تستی), descriptive (تشریحی), true_false (صحیح/غلط), fill_blank (جای خالی)
    text = Column(Text, nullable=False)  # متن سوال (پشتیبانی از KaTeX)
    options_json = Column(Text, nullable=True)  # گزینه‌ها برای تستی به صورت JSON string
    correct_answer = Column(
        Text, nullable=True
    )  # پاسخ صحیح برای تستی، صحیح/غلط یا جای خالی
    points = Column(Float, default=1.0)  # بارم سوال
    order_index = Column(Integer, default=0)

    assessment = relationship("Assessment", back_populates="questions")


class AssessmentSubmission(Base):
    __tablename__ = "assessment_submissions"

    id = Column(Integer, primary_key=True, index=True)
    assessment_id = Column(
        Integer, ForeignKey("assessments.id", ondelete="CASCADE"), nullable=False
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    started_at = Column(DateTime, default=datetime.utcnow)
    submitted_at = Column(DateTime, nullable=True)
    total_score = Column(Float, default=0.0)
    focus_lost_count = Column(
        Integer, default=0
    )  # تعداد دفعات خروج از صفحه / از دست رفتن تمرکز
    status = Column(String(50), default="in_progress")  # in_progress, submitted, graded

    assessment = relationship("Assessment", back_populates="submissions")
    user = relationship("User")
    answers = relationship(
        "AnswerSubmission", back_populates="submission", cascade="all, delete-orphan"
    )


class AnswerSubmission(Base):
    __tablename__ = "answer_submissions"

    id = Column(Integer, primary_key=True, index=True)
    submission_id = Column(
        Integer,
        ForeignKey("assessment_submissions.id", ondelete="CASCADE"),
        nullable=False,
    )
    question_id = Column(
        Integer,
        ForeignKey("assessment_questions.id", ondelete="CASCADE"),
        nullable=False,
    )
    student_answer = Column(Text, nullable=True)  # پاسخ متن دانش‌آموز یا گزینه انتخابی
    image_path = Column(
        String(500), nullable=True
    )  # مسیر عکس آپلود شده برای سوالات تشریحی
    score_awarded = Column(Float, default=0.0)  # نمره کسب شده برای این سوال
    teacher_feedback = Column(Text, nullable=True)  # نظر و بازخورد معلم

    submission = relationship("AssessmentSubmission", back_populates="answers")
    question = relationship("Question")
