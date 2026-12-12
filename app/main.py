from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from contextlib import asynccontextmanager
from .database import init_db
from .routers.auth import router as auth_router
from .routers.classrooms import router as classrooms_router
from .routers.live import router as live_router
from app.routers import attendance
import os


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(title="ClassIta API", lifespan=lifespan)
app.include_router(auth_router)
app.include_router(classrooms_router)
app.include_router(live_router)
app.include_router(attendance.router)
from app.routers.assessments import router as assessments_router

app.include_router(assessments_router)


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
async def read_index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


@app.get("/room")
async def read_room():
    return FileResponse(os.path.join(STATIC_DIR, "room.html"))


@app.get("/api/health")
async def health_check():
    return {"status": "ok", "app": "ClassIta"}
