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
