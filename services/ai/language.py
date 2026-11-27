"""
Language helpers for FAEDA AI (Arabic and English).

* detect_language(text)  - "ar" / "en" / None (no letters), by script, ignoring Latin words
  that are only tool names inside an Arabic sentence.
* resolve_reply_language(actor_pref, ui_language, message) - which language the assistant must
  answer in: the user's explicit switcher choice, else the language of their latest message,
  else the interface language.
"""
import re
from typing import Optional

_ARABIC = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]")
_LATIN = re.compile(r"[A-Za-z]")

REPLY_CHOICES = ("auto", "ar", "en")


def detect_language(text: Optional[str]) -> Optional[str]:
    """Dominant script of `text`: "ar", "en", or None when it has no letters (e.g. "123", "ok?")."""
    if not text:
        return None
    arabic = len(_ARABIC.findall(text))
    latin = len(_LATIN.findall(text))
    if arabic == 0 and latin == 0:
        return None
    # An Arabic sentence that merely mentions "Python" or "React" is still Arabic, and an English
    # sentence that mentions one Arabic city name is still English: the dominant script wins.
    return "ar" if arabic > latin else "en"


def normalize_reply_pref(value) -> str:
    return value if value in REPLY_CHOICES else "auto"


def resolve_reply_language(reply_pref: str, ui_language: str, message: Optional[str]) -> str:
    """Return "ar" or "en"."""
    if reply_pref in ("ar", "en"):
        return reply_pref
    return detect_language(message) or ("ar" if ui_language == "ar" else "en")
