import os

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..auth import extract_user_info, verify_eitaa_init_data
from ..database import get_db
from ..models import User
from ..schemas import AuthRequest, UserResponse

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/eitaa", response_model=UserResponse)
def authenticate_eitaa(payload: AuthRequest, db: Session = Depends(get_db)):
    bot_token = os.getenv("EITAA_BOT_TOKEN")
    if not bot_token:
        raise HTTPException(status_code=503, detail="Eitaa bot token is not configured")

    if not verify_eitaa_init_data(payload.init_data, bot_token):
        raise HTTPException(status_code=401, detail="Invalid Eitaa initData")

    user_data = extract_user_info(payload.init_data)
    eitaa_id = user_data.get("id")
    if eitaa_id is None:
        raise HTTPException(status_code=400, detail="User ID is missing from initData")

    eitaa_id = str(eitaa_id)
    user = db.query(User).filter(User.eitaa_id == eitaa_id).first()

    if user is None:
        user = User(eitaa_id=eitaa_id)

    user.first_name = user_data.get("first_name")
    user.last_name = user_data.get("last_name")
    user.username = user_data.get("username")

    db.add(user)
    db.commit()
    db.refresh(user)

    return user
