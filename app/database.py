from sqlalchemy import (
    create_engine,
    Column,
    Integer,
    String,
    Boolean,
    DateTime,
    ForeignKey,
    Text,
)
from sqlalchemy.orm import declarative_base, sessionmaker, relationship
from datetime import datetime
import os

# مسیر فایل دیتابیس محلی
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "classita.db")
DATABASE_URL = f"sqlite:///{DB_PATH}"

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


# مدل جدول کاربران (دانش‌آموزان و اساتید با شناسه ایتا)
class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    eitaa_id = Column(String(100), unique=True, index=True, nullable=False)
    first_name = Column(String(100), nullable=True)
    last_name = Column(String(100), nullable=True)
    username = Column(String(100), nullable=True)
    is_teacher = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)


# تابع کمکی برای ساخت تمام جدول‌ها
def init_db():
    Base.metadata.create_all(bind=engine)


# Dependency برای تزریق سشن دیتابیس در روت‌های FastAPI
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
