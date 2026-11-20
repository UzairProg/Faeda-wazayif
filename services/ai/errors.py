"""
Typed AI errors.

Every error carries a stable machine `code`, an HTTP status, and SAFE bilingual
messages. Provider details (keys, raw SDK text, request bodies) are never placed in
these messages - they are logged server-side only.
"""
from typing import Optional


class AIError(Exception):
    code = "ai_error"
    http_status = 500
    message_en = "The AI service encountered an unexpected problem."
    message_ar = "واجهت خدمة الذكاء الاصطناعي مشكلة غير متوقعة."

    def __init__(self, message_en: Optional[str] = None, *, retry_after: Optional[int] = None):
        super().__init__(message_en or self.message_en)
        if message_en:
            self.message_en = message_en
        self.retry_after = retry_after

    def to_payload(self) -> dict:
        payload = {
            "success": False,
            "error": self.code,
            "message": self.message_ar,
            "message_en": self.message_en,
        }
        if self.retry_after is not None:
            payload["retry_after_seconds"] = self.retry_after
        return payload


class AIAuthenticationRequired(AIError):
    code = "auth_required"
    http_status = 401
    message_en = "Please sign in with a real account to use the AI assistant."
    message_ar = "يرجى تسجيل الدخول بحساب حقيقي لاستخدام المساعد الذكي."


class AIPermissionDenied(AIError):
    code = "forbidden"
    http_status = 403
    message_en = "Your account type is not allowed to use this AI feature."
    message_ar = "نوع حسابك غير مسموح له باستخدام هذه الميزة."


class AIFeatureNotFound(AIError):
    code = "feature_not_found"
    http_status = 404
    message_en = "Unknown AI feature."
    message_ar = "ميزة الذكاء الاصطناعي غير موجودة."


class AIValidationError(AIError):
    code = "invalid_request"
    http_status = 400
    message_en = "The request is invalid."
    message_ar = "الطلب غير صالح."


class AIRateLimitExceeded(AIError):
    code = "rate_limited"
    http_status = 429
    message_en = "You have reached your AI usage limit. Please try again later."
    message_ar = "لقد بلغت الحد المسموح لاستخدام المساعد الذكي. يرجى المحاولة لاحقاً."


class AIDisabledError(AIError):
    code = "ai_disabled"
    http_status = 503
    message_en = "The AI assistant is currently disabled."
    message_ar = "المساعد الذكي معطل حالياً."


class AINotConfiguredError(AIError):
    code = "ai_not_configured"
    http_status = 503
    message_en = "The AI assistant is not configured yet."
    message_ar = "لم يتم إعداد المساعد الذكي بعد."


class AIProviderBusy(AIError):
    code = "ai_busy"
    http_status = 503
    message_en = "The AI provider is busy. Please retry shortly."
    message_ar = "مزود الذكاء الاصطناعي مشغول حالياً. يرجى إعادة المحاولة بعد قليل."


class AIProviderTimeout(AIError):
    code = "ai_timeout"
    http_status = 504
    message_en = "The AI provider took too long to respond."
    message_ar = "استغرق مزود الذكاء الاصطناعي وقتاً طويلاً في الرد."


class AIProviderError(AIError):
    code = "ai_provider_error"
    http_status = 502
    message_en = "The AI provider is unavailable. Please try again later."
    message_ar = "مزود الذكاء الاصطناعي غير متاح حالياً. يرجى المحاولة لاحقاً."


class AIRefusalError(AIError):
    code = "ai_refused"
    http_status = 422
    message_en = "The assistant cannot help with that request."
    message_ar = "لا يستطيع المساعد الإجابة عن هذا الطلب."


class AIToolLoopError(AIError):
    code = "ai_tool_loop_limit"
    http_status = 500
    message_en = "The assistant could not finish the request."
    message_ar = "تعذر على المساعد إكمال الطلب."
