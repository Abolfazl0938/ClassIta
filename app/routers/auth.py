import os
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..auth import extract_user_info, verify_eitaa_init_data
from ..database import get_db
from ..models import User
from ..schemas import AuthRequest, GuestLoginRequest, UserResponse

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/guest", response_model=UserResponse, status_code=status.HTTP_200_OK)
def guest_login(payload: GuestLoginRequest, db: Session = Depends(get_db)):
    """ورود سریع و بدون دردسر با نام دلخواه برای تست یا استفاده آزاد"""
    cleaned_name = payload.name.strip()
    if not cleaned_name:
        raise HTTPException(status_code=400, detail="نام نمی‌تواند خالی باشد")

    # پیدا کردن کاربر با همین نام یا ساخت کاربر جدید
    user = db.query(User).filter(User.display_name == cleaned_name).first()
    if not user:
        user = User(
            display_name=cleaned_name,
            first_name=cleaned_name,
        )
        db.add(user)
        db.commit()
        db.refresh(user)

    return user


@router.post("/eitaa", response_model=UserResponse)
def authenticate_eitaa(payload: AuthRequest, db: Session = Depends(get_db)):
    """احراز هویت استاندارد مینی‌اپ ایتا در صورت وجود توکن بات"""
    bot_token = os.getenv("EITAA_BOT_TOKEN")
    if not bot_token:
        raise HTTPException(status_code=503, detail="Eitaa bot token is not configured")

    if not verify_eitaa_init_data(payload.init_data, bot_token):
        raise HTTPException(status_code=401, detail="Invalid Eitaa initData")

    user_data = extract_user_info(payload.init_data)
    eitaa_id = user_data.get("id")
    if eitaa_id is None:
        raise HTTPException(status_code=400, detail="User ID is missing from initData")

    user = db.query(User).filter(User.eitaa_id == int(eitaa_id)).first()
    first_name = user_data.get("first_name", "کاربر")
    last_name = user_data.get("last_name", "")
    full_name = f"{first_name} {last_name}".strip()

    if user is None:
        user = User(
            eitaa_id=int(eitaa_id),
            display_name=full_name or f"کاربر {eitaa_id}",
            first_name=first_name,
            last_name=last_name,
            username=user_data.get("username"),
        )
    else:
        user.first_name = first_name
        user.last_name = last_name
        user.username = user_data.get("username")
        user.display_name = full_name or user.display_name

    db.add(user)
    db.commit()
    db.refresh(user)

    return user
