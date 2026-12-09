from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from contextlib import asynccontextmanager
from .database import init_db
from .routers.auth import router as auth_router
from .routers.classrooms import router as classrooms_router
import os


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(title="ClassIta API", lifespan=lifespan)
app.include_router(auth_router)
app.include_router(classrooms_router)

# مسیر پوشه استاتیک
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")

# سرو کردن فایل‌های استاتیک
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
async def read_index():
    # بازگرداندن فایل فرانت‌اند مینی‌اپ
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


@app.get("/api/health")
async def health_check():
    return {"status": "ok", "app": "ClassIta"}
