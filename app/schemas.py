from datetime import datetime
from typing import Optional
from pydantic import BaseModel


# مدل داده ورودی برای احراز هویت اولیه از سمت ایتا
class AuthRequest(BaseModel):
    init_data: str


# مدل بازگشتی اطلاعات کاربر به فرانت‌اند
class UserResponse(BaseModel):
    id: int
    eitaa_id: str
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    username: Optional[str] = None
    is_teacher: bool
    created_at: datetime

    class Config:
        from_attributes = True


from datetime import datetime
from typing import Optional, List
from pydantic import BaseModel, Field


# مدل داده ورودی برای احراز هویت اولیه از سمت ایتا
class AuthRequest(BaseModel):
    init_data: str


# مدل بازگشتی اطلاعات کاربر به فرانت‌اند
class UserResponse(BaseModel):
    id: int
    eitaa_id: int
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    username: Optional[str] = None
    is_teacher: bool
    created_at: datetime

    class Config:
        from_attributes = True


# --- اسکیماهای مدیریت کلاس درس (Classroom) ---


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
    join_code: str = Field(
        ..., min_length=4, max_length=10, description="کد دعوت به کلاس"
    )
    user_id: int = Field(..., description="شناسه کاربر/دانش‌آموز ملحق‌شونده")


class EnrollmentResponse(BaseModel):
    id: int
    user_id: int
    classroom_id: int
    joined_at: datetime
    classroom: ClassroomResponse

    class Config:
        from_attributes = True
