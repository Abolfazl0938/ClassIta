# app/main.py
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse

app = FastAPI()

# سرو کردن فایل‌های استاتیک (CSS, JS)
app.mount("/static", StaticFiles(directory="app/static"), name="static")


@app.get("/")
async def read_index():
    return HTMLResponse(content="<h1>به کلاسیتا خوش آمدید!</h1>")


# برای اجرا در ترمینال: uvicorn app.main:app --reload
