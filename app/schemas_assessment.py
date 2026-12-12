from pydantic import BaseModel, Field
from typing import List, Optional


class QuestionCreate(BaseModel):
    question_type: str  # mcq, descriptive, true_false, fill_blank
    text: str
    options: Optional[List[str]] = None  # برای سوالات تستی
    correct_answer: Optional[str] = None
    points: float = 1.0


class AssessmentCreate(BaseModel):
    title: str
    description: Optional[str] = None
    duration_minutes: int = 30
    randomize_questions: bool = True
    questions: List[QuestionCreate] = []


class QuestionResponse(BaseModel):
    id: int
    question_type: str
    text: str
    options: Optional[List[str]] = None
    points: float
    order_index: int

    class Config:
        from_attributes = True


class AssessmentResponse(BaseModel):
    id: int
    classroom_id: int
    title: str
    description: Optional[str] = None
    duration_minutes: int
    is_active: bool
    randomize_questions: bool
    questions: List[QuestionResponse] = []

    class Config:
        from_attributes = True


class AnswerSubmitItem(BaseModel):
    question_id: int
    student_answer: Optional[str] = None


class SubmissionFinishRequest(BaseModel):
    focus_lost_count: int = 0
    answers: List[AnswerSubmitItem] = []
