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


_MD_BOLD = re.compile(r"(\*\*|__)(.+?)\1", re.DOTALL)
_MD_ITALIC = re.compile(r"(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])")
_MD_LINK = re.compile(r"\[([^\]\n]+)\]\(([^)\s]+)\)")
_URL = re.compile(r"https?://[^\s/)]+(/[^\s)]*)?")
_MD_HEADING = re.compile(r"^[ \t]*#{1,6}[ \t]+", re.MULTILINE)
_MD_BULLET = re.compile(r"^([ \t]*)[*\u2022][ \t]+", re.MULTILINE)


def to_plain_text(text: str) -> str:
    """Strip markdown emphasis/headings/backticks: the chat widget renders raw text."""
    text = _URL.sub(lambda m: m.group(1) or "", text)  # models invent domains; keep only the FAEDA path
    text = _MD_LINK.sub(r"\1 (\2)", text)
    text = _MD_BOLD.sub(r"\2", text)
    text = _MD_ITALIC.sub(r"\1", text)
    text = _MD_HEADING.sub("", text)
    text = _MD_BULLET.sub(r"\1- ", text)
    return text.replace("`", "")
