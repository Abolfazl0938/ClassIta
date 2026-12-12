import os
import json
import random
import shutil
from datetime import datetime, timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    Assessment,
    Question,
    AssessmentSubmission,
    AnswerSubmission,
    Classroom,
    User,
    ClassEnrollment,
)
from app.schemas_assessment import (
    AssessmentCreate,
    AssessmentResponse,
    QuestionResponse,
    SubmissionFinishRequest,
)

router = APIRouter(prefix="/api/assessments", tags=["Assessments"])

UPLOAD_DIR = "app/static/uploads/assessments"
os.makedirs(UPLOAD_DIR, exist_ok=True)


# -------------------------------------------------------------
# 1. بخش مدرس: ایجاد و مدیریت آزمون
# -------------------------------------------------------------
@router.post("/classroom/{classroom_id}", response_model=AssessmentResponse)
def create_assessment(
    classroom_id: int,
    payload: AssessmentCreate,
    teacher_id: int,
    db: Session = Depends(get_db),
):
    classroom = db.query(Classroom).filter(Classroom.id == classroom_id).first()
    if not classroom:
        raise HTTPException(status_code=404, detail="کلاس پیدا نشد.")
    if classroom.teacher_id != teacher_id:
        raise HTTPException(
            status_code=403, detail="فقط مدرس کلاس مجاز به ایجاد آزمون است."
        )

    new_assessment = Assessment(
        classroom_id=classroom_id,
        title=payload.title,
        description=payload.description,
        duration_minutes=payload.duration_minutes,
        randomize_questions=payload.randomize_questions,
        is_active=False,
    )
    db.add(new_assessment)
    db.commit()
    db.refresh(new_assessment)

    # افزودن سوالات
    for idx, q in enumerate(payload.questions):
        opt_json = json.dumps(q.options, ensure_ascii=False) if q.options else None
        corr_ans = q.correct_answer.strip() if q.correct_answer else None

        question_item = Question(
            assessment_id=new_assessment.id,
            question_type=q.question_type,
            text=q.text,
            options_json=opt_json,
            correct_answer=corr_ans,
            points=q.points,
            order_index=idx,
        )
        db.add(question_item)

    db.commit()
    db.refresh(new_assessment)
    return parse_assessment_response(new_assessment)


@router.patch("/{assessment_id}/toggle-status")
def toggle_assessment_status(
    assessment_id: int, teacher_id: int, db: Session = Depends(get_db)
):
    assessment = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not assessment:
        raise HTTPException(status_code=404, detail="آزمون یافت نشد.")
    if assessment.classroom.teacher_id != teacher_id:
        raise HTTPException(status_code=403, detail="عدم دسترسی مدرس.")

    assessment.is_active = not assessment.is_active
    db.commit()
    return {"message": "وضعیت آزمون تغییر کرد", "is_active": assessment.is_active}


@router.get("/classroom/{classroom_id}")
def list_classroom_assessments(classroom_id: int, db: Session = Depends(get_db)):
    assessments = (
        db.query(Assessment)
        .filter(Assessment.classroom_id == classroom_id)
        .order_by(Assessment.id.desc())
        .all()
    )
    result = []
    for asm in assessments:
        result.append(
            {
                "id": asm.id,
                "title": asm.title,
                "duration_minutes": asm.duration_minutes,
                "is_active": asm.is_active,
                "questions_count": len(asm.questions),
                "created_at": asm.created_at.strftime("%Y-%m-%d %H:%M"),
            }
        )
    return result


# -------------------------------------------------------------
# 2. بخش دانش‌آموز: شروع و پاسخ‌دهی به آزمون با رندومایزر و تایمر
# -------------------------------------------------------------
@router.post("/{assessment_id}/start")
def start_assessment(assessment_id: int, user_id: int, db: Session = Depends(get_db)):
    assessment = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not assessment:
        raise HTTPException(status_code=404, detail="آزمون یافت نشد.")
    if not assessment.is_active:
        raise HTTPException(
            status_code=400, detail="این آزمون در حال حاضر غیرفعال است."
        )

    # بررسی یا ایجاد شروع آزمون
    submission = (
        db.query(AssessmentSubmission)
        .filter(
            AssessmentSubmission.assessment_id == assessment_id,
            AssessmentSubmission.user_id == user_id,
        )
        .first()
    )

    if not submission:
        submission = AssessmentSubmission(
            assessment_id=assessment_id,
            user_id=user_id,
            started_at=datetime.utcnow(),
            status="in_progress",
        )
        db.add(submission)
        db.commit()
        db.refresh(submission)
    elif submission.status != "in_progress":
        return {
            "already_submitted": True,
            "total_score": submission.total_score,
            "status": submission.status,
        }

    # محاسبه زمان باقیمانده بر حسب ثانیه
    elapsed_seconds = (datetime.utcnow() - submission.started_at).total_seconds()
    total_allowed_seconds = assessment.duration_minutes * 60
    remaining_seconds = max(0, int(total_allowed_seconds - elapsed_seconds))

    if remaining_seconds <= 0:
        submission.status = "submitted"
        submission.submitted_at = datetime.utcnow()
        db.commit()
        return {"already_submitted": True, "message": "زمان آزمون به پایان رسیده است."}

    # دریافت سوالات و رندومایز کردن در صورت فعال بودن
    questions = list(assessment.questions)
    if assessment.randomize_questions:
        # برای ثبات ترتیب در همان آزمون، سید را روی شناسه کاربر + آزمون تنظیم می‌کنیم
        rnd = random.Random(f"{user_id}_{assessment_id}")
        rnd.shuffle(questions)

    questions_data = []
    for q in questions:
        options = json.loads(q.options_json) if q.options_json else None
        if options and assessment.randomize_questions:
            rnd = random.Random(f"{user_id}_{q.id}")
            rnd.shuffle(options)

        questions_data.append(
            {
                "id": q.id,
                "question_type": q.question_type,
                "text": q.text,
                "options": options,
                "points": q.points,
            }
        )

    return {
        "submission_id": submission.id,
        "title": assessment.title,
        "description": assessment.description,
        "duration_minutes": assessment.duration_minutes,
        "remaining_seconds": remaining_seconds,
        "questions": questions_data,
    }


# -------------------------------------------------------------
# 3. ثبت و تصحیح پاسخ‌ها + پایان آزمون
# -------------------------------------------------------------
@router.post("/{submission_id}/finish")
def finish_assessment(
    submission_id: int,
    payload: SubmissionFinishRequest,
    user_id: int,
    db: Session = Depends(get_db),
):
    submission = (
        db.query(AssessmentSubmission)
        .filter(
            AssessmentSubmission.id == submission_id,
            AssessmentSubmission.user_id == user_id,
        )
        .first()
    )

    if not submission:
        raise HTTPException(status_code=404, detail="برگه آزمون یافت نشد.")
    if submission.status != "in_progress":
        return {
            "message": "آزمون قبلاً ثبت شده است.",
            "total_score": submission.total_score,
        }

    submission.focus_lost_count = payload.focus_lost_count
    submission.submitted_at = datetime.utcnow()

    total_score = 0.0
    has_descriptive = False

    # ثبت پاسخ‌ها و تصحیح خودکار تست‌ها
    for item in payload.answers:
        question = db.query(Question).filter(Question.id == item.question_id).first()
        if not question:
            continue

        existing_answer = (
            db.query(AnswerSubmission)
            .filter(
                AnswerSubmission.submission_id == submission.id,
                AnswerSubmission.question_id == question.id,
            )
            .first()
        )

        if not existing_answer:
            existing_answer = AnswerSubmission(
                submission_id=submission.id, question_id=question.id
            )
            db.add(existing_answer)

        existing_answer.student_answer = item.student_answer

        # منطق تصحیح خودکار
        if question.question_type in ["mcq", "true_false"]:
            if item.student_answer and question.correct_answer:
                if item.student_answer.strip() == question.correct_answer.strip():
                    existing_answer.score_awarded = question.points
                    total_score += question.points
                else:
                    existing_answer.score_awarded = 0.0
        elif question.question_type == "fill_blank":
            if item.student_answer and question.correct_answer:
                # حذف فاصله‌های اضافی و مقایسه متنی
                if (
                    item.student_answer.strip().lower()
                    == question.correct_answer.strip().lower()
                ):
                    existing_answer.score_awarded = question.points
                    total_score += question.points
                else:
                    existing_answer.score_awarded = 0.0
        elif question.question_type == "descriptive":
            has_descriptive = True
            # سوال تشریحی نمره‌اش منتظر تصحیح معلم می‌ماند

    submission.total_score = total_score
    submission.status = "graded" if not has_descriptive else "submitted"
    db.commit()

    return {
        "message": "پاسخ‌ها با موفقیت ثبت شدند.",
        "status": submission.status,
        "total_score": submission.total_score,
        "focus_lost_count": submission.focus_lost_count,
    }


# آپلود عکس پاسخ تشریحی
@router.post("/{submission_id}/upload-answer-image")
def upload_answer_image(
    submission_id: int,
    question_id: int = Form(...),
    user_id: int = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    submission = (
        db.query(AssessmentSubmission)
        .filter(
            AssessmentSubmission.id == submission_id,
            AssessmentSubmission.user_id == user_id,
        )
        .first()
    )
    if not submission:
        raise HTTPException(status_code=404, detail="برگه آزمون یافت نشد.")

    filename = f"sub_{submission_id}_q_{question_id}_{int(datetime.utcnow().timestamp())}_{file.filename}"
    file_path = os.path.join(UPLOAD_DIR, filename)

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    static_url = f"/static/uploads/assessments/{filename}"

    answer = (
        db.query(AnswerSubmission)
        .filter(
            AnswerSubmission.submission_id == submission_id,
            AnswerSubmission.question_id == question_id,
        )
        .first()
    )

    if not answer:
        answer = AnswerSubmission(
            submission_id=submission_id, question_id=question_id, image_path=static_url
        )
        db.add(answer)
    else:
        answer.image_path = static_url

    db.commit()
    return {"message": "تصویر با موفقیت بارگذاری شد.", "image_url": static_url}


# -------------------------------------------------------------
# 4. بخش نمره‌دهی مدرس (پنل تصحیح تشریحی)
# -------------------------------------------------------------
@router.get("/{assessment_id}/submissions")
def get_assessment_submissions(
    assessment_id: int, teacher_id: int, db: Session = Depends(get_db)
):
    assessment = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not assessment or assessment.classroom.teacher_id != teacher_id:
        raise HTTPException(status_code=403, detail="عدم دسترسی به برگه‌های آزمون.")

    submissions = (
        db.query(AssessmentSubmission)
        .filter(AssessmentSubmission.assessment_id == assessment_id)
        .all()
    )

    result = []
    for sub in submissions:
        user = sub.user
        result.append(
            {
                "submission_id": sub.id,
                "student_id": user.id,
                "student_name": f"{user.first_name or ''} {user.last_name or user.display_name}".strip(),
                "status": sub.status,
                "total_score": sub.total_score,
                "focus_lost_count": sub.focus_lost_count,
                "started_at": (
                    sub.started_at.strftime("%H:%M:%S") if sub.started_at else None
                ),
                "submitted_at": (
                    sub.submitted_at.strftime("%H:%M:%S") if sub.submitted_at else None
                ),
            }
        )
    return result


@router.get("/submission/{submission_id}/review")
def review_submission_detail(
    submission_id: int, teacher_id: int, db: Session = Depends(get_db)
):
    submission = (
        db.query(AssessmentSubmission)
        .filter(AssessmentSubmission.id == submission_id)
        .first()
    )
    if not submission or submission.assessment.classroom.teacher_id != teacher_id:
        raise HTTPException(status_code=403, detail="عدم دسترسی مدرس.")

    questions_review = []
    for q in submission.assessment.questions:
        ans = (
            db.query(AnswerSubmission)
            .filter(
                AnswerSubmission.submission_id == submission.id,
                AnswerSubmission.question_id == q.id,
            )
            .first()
        )

        questions_review.append(
            {
                "question_id": q.id,
                "type": q.question_type,
                "text": q.text,
                "max_points": q.points,
                "correct_answer": q.correct_answer,
                "student_answer": ans.student_answer if ans else None,
                "image_path": ans.image_path if ans else None,
                "score_awarded": ans.score_awarded if ans else 0.0,
                "teacher_feedback": ans.teacher_feedback if ans else "",
            }
        )

    return {
        "submission_id": submission.id,
        "student_name": submission.user.display_name,
        "total_score": submission.total_score,
        "status": submission.status,
        "focus_lost_count": submission.focus_lost_count,
        "questions": questions_review,
    }


@router.post("/submission/{submission_id}/grade-descriptive")
def grade_descriptive_question(
    submission_id: int,
    question_id: int,
    score: float,
    feedback: Optional[str] = None,
    teacher_id: int = 1,
    db: Session = Depends(get_db),
):
    submission = (
        db.query(AssessmentSubmission)
        .filter(AssessmentSubmission.id == submission_id)
        .first()
    )
    if not submission or submission.assessment.classroom.teacher_id != teacher_id:
        raise HTTPException(status_code=403, detail="عدم دسترسی.")

    ans = (
        db.query(AnswerSubmission)
        .filter(
            AnswerSubmission.submission_id == submission_id,
            AnswerSubmission.question_id == question_id,
        )
        .first()
    )

    if not ans:
        ans = AnswerSubmission(
            submission_id=submission_id,
            question_id=question_id,
            score_awarded=score,
            teacher_feedback=feedback,
        )
        db.add(ans)
    else:
        ans.score_awarded = score
        ans.teacher_feedback = feedback

    # بازتولید نمره کل
    db.commit()
    all_answers = (
        db.query(AnswerSubmission)
        .filter(AnswerSubmission.submission_id == submission_id)
        .all()
    )
    submission.total_score = sum(a.score_awarded for a in all_answers)
    submission.status = "graded"
    db.commit()

    return {"message": "نمره با موفقیت ثبت شد.", "total_score": submission.total_score}


# تابع کمکی برای فرمت پاسخ
def parse_assessment_response(assessment: Assessment) -> AssessmentResponse:
    q_res = []
    for q in assessment.questions:
        opts = json.loads(q.options_json) if q.options_json else None
        q_res.append(
            QuestionResponse(
                id=q.id,
                question_type=q.question_type,
                text=q.text,
                options=opts,
                points=q.points,
                order_index=q.order_index,
            )
        )
    return AssessmentResponse(
        id=assessment.id,
        classroom_id=assessment.classroom_id,
        title=assessment.title,
        description=assessment.description,
        duration_minutes=assessment.duration_minutes,
        is_active=assessment.is_active,
        randomize_questions=assessment.randomize_questions,
        questions=q_res,
    )
