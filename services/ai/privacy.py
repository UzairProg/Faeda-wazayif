"""
Privacy guard for anything the model is allowed to see.

Defense in depth: tool handlers should already return only minimal data, but every
tool result passes through `scrub_output` before it reaches the model, so a careless
handler cannot leak credentials, contact details or identifiers.
"""
import re
from typing import Any

# Keys that must never reach the model (compared case-insensitively, ignoring _ and -).
FORBIDDEN_KEYS = {
    "password", "passwordhash", "loginpassword", "token", "authtoken", "accesstoken",
    "secret", "apikey", "email", "companyemail", "mobile", "phone", "phonenumber",
    "whatsapp", "nationalid", "iban", "bankaccount", "cv", "cvpath", "img", "image",
    "resumetext", "address", "dateofbirth", "dob", "userid", "fullname",
}

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
# International (+/00 prefix) or Saudi local mobile (05XXXXXXXX). Plain salaries/years are not matched.
_PHONE_RE = re.compile(r"(?<!\w)(?:(?:\+|00)\d[\d\s\-]{7,}\d|05\d{8})(?!\w)")

REDACTED = "[redacted]"


def _norm(key: Any) -> str:
    return re.sub(r"[_\-\s]", "", str(key)).lower()


def redact_text(text: str) -> str:
    """Mask e-mail addresses and phone numbers inside free text."""
    text = _EMAIL_RE.sub("[email]", text)
    return _PHONE_RE.sub("[phone]", text)


def scrub_output(value: Any) -> Any:
    """Recursively drop forbidden keys and mask PII in strings."""
    if isinstance(value, dict):
        return {k: scrub_output(v) for k, v in value.items() if _norm(k) not in FORBIDDEN_KEYS}
    if isinstance(value, (list, tuple, set)):
        return [scrub_output(v) for v in value]
    if isinstance(value, str):
        return redact_text(value)
    return value
