import hmac
import hashlib
import json
from urllib.parse import parse_qsl


def verify_eitaa_init_data(init_data: str, bot_token: str) -> bool:
    """
    اعتبارسنجی داده‌های ورودی از سمت مینی‌اپ ایتا
    اگر داده‌ها دستکاری نشده باشند خروجی True است.
    """
    try:
        # ۱. تجزیه رشته کوئری به یک دیکشنری پایتونی
        vals = dict(parse_qsl(init_data))
        if "hash" not in vals:
            return False

        received_hash = vals.pop("hash")

        # ۲. مرتب‌سازی الفبایی کلیدها طبق استاندارد ایتا
        data_check_string = "\n".join([f"{k}={v}" for k, v in sorted(vals.items())])

        # ۳. ساخت کلید رمزنگاری با WebAppData و توکن بات
        secret_key = hmac.new(
            b"WebAppData", bot_token.encode(), hashlib.sha256
        ).digest()

        # ۴. محاسبه هش مورد انتظار
        calculated_hash = hmac.new(
            secret_key, data_check_string.encode(), hashlib.sha256
        ).hexdigest()

        # ۵. مقایسه ایمن دو مقدار هش (برای جلوگیری از Timing Attacks)
        return hmac.compare_digest(calculated_hash, received_hash)
    except Exception:
        return False


def extract_user_info(init_data: str) -> dict:
    """
    استخراج اطلاعات کاربر (آیدی، نام و نام‌خانوادگی) از رشته initData
    """
    try:
        vals = dict(parse_qsl(init_data))
        user_json = vals.get("user", "{}")
        return json.loads(user_json)
    except Exception:
        return {}
