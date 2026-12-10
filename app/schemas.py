from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field


# مدل ورود ساده و آزاد (مهمان/مستقل)
class GuestLoginRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=50, description="نام نمایشی کاربر")


# مدل احراز هویت ایتا
class AuthRequest(BaseModel):
    init_data: str


# مدل بازگشتی اطلاعات کاربر
class UserResponse(BaseModel):
    id: int
    display_name: str
    eitaa_id: Optional[int] = None
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    username: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True


# --- اسکیماهای کلاس ---


class ClassroomCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=150, description="عنوان کلاس")
    description: Optional[str] = Field(None, max_length=500, description="توضیحات کلاس")
    teacher_id: int = Field(..., description="شناسه استادی که کلاس را می‌سازد")


class ClassroomResponse(BaseModel):
    id: int
    title: str
    description: Optional[str] = None
    join_code: str
    teacher_id: int
    is_active: bool
    created_at: datetime

    class Config:
        from_attributes = True


class ClassroomJoin(BaseModel):
    join_code: str = Field(..., min_length=4, max_length=10, description="کد دعوت کلاس")
    user_id: int = Field(..., description="شناسه کاربر ملحق‌شونده")


class StudentInfo(BaseModel):
    id: int
    display_name: str
    joined_at: datetime

    class Config:
        from_attributes = True


class EnrollmentResponse(BaseModel):
    id: int
    user_id: int
    classroom_id: int
    joined_at: datetime
    classroom: ClassroomResponse

    class Config:
        from_attributes = True
