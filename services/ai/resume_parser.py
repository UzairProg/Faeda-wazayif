"""
Secure, in-memory resume text extraction (PDF and DOCX).

Security and privacy rules enforced here:
  * The upload is read into memory only. Nothing is written to disk, to the database or to a log.
  * Type is verified three ways: the file extension, the declared content type and the file's real "magic bytes"
    (a renamed .exe/.zip/.html is rejected). Legacy .doc and password-protected files are refused with a clear message.
  * Size is capped (default 5 MB) before any parsing; PDFs are read for at most MAX_PAGES pages; DOCX archives are
    checked for zip-bomb ratios and entry counts before they are opened.
  * Extracted text is stripped of control characters and capped, and it is only ever analysed, never executed.
  * Errors raised here carry bilingual, user-safe messages; internal exception text is never returned.
"""
import io
import logging
import re
import unicodedata
import zipfile
from dataclasses import dataclass
from typing import Optional

# PDF libraries log fragments of the documents they read at DEBUG level. Resume content must never reach the logs,
# whatever the application's log level is, so these loggers are pinned to WARNING.
for _name in ("pdfminer", "pdfplumber", "PyPDF2", "pypdf", "fontTools", "PIL", "docx"):
    logging.getLogger(_name).setLevel(logging.WARNING)

logger = logging.getLogger("faeda.ai.resume")

MAX_BYTES = 5 * 1024 * 1024
MAX_PAGES = 12
MAX_TEXT_CHARS = 60_000
MIN_TEXT_CHARS = 80
MAX_ZIP_ENTRIES = 2000
MAX_ZIP_UNCOMPRESSED = 40 * 1024 * 1024
ALLOWED = {
    "pdf": ("application/pdf",),
    "docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/zip",
             "application/x-zip-compressed"),
}
GENERIC_TYPES = ("application/octet-stream", "binary/octet-stream", "")


class ResumeError(Exception):
    """A user-facing resume problem. `code` is stable; messages are safe to show."""

    def __init__(self, code: str, status: int, en: str, ar: str):
        super().__init__(en)
        self.code, self.status, self.message_en, self.message_ar = code, status, en, ar

    def to_payload(self) -> dict:
        return {"success": False, "error": self.code, "message": self.message_ar, "message_en": self.message_en}


def _err(code: str, status: int, en: str, ar: str) -> ResumeError:
    return ResumeError(code, status, en, ar)


@dataclass
class ExtractedResume:
    text: str
    kind: str            # pdf | docx
    pages: int           # real page count for PDFs; estimated for DOCX
    truncated: bool      # more pages/characters existed than were analysed


_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f​-‏‪-‮⁦-⁩﻿]")


def clean_text(text: str) -> str:
    text = unicodedata.normalize("NFKC", text or "")
    text = _CONTROL.sub("", text).replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t ]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return "\n".join(line.rstrip() for line in text.split("\n")).strip()


def _extension(filename: Optional[str]) -> str:
    name = (filename or "").strip().rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def validate_upload(data: Optional[bytes], filename: Optional[str], content_type: Optional[str]) -> str:
    """Return the verified kind ("pdf" | "docx") or raise ResumeError. Cheap checks only; no parsing."""
    if not filename or data is None:
        raise _err("file_missing", 400, "Please choose a resume file (PDF or DOCX).", "يرجى اختيار ملف السيرة الذاتية (PDF أو DOCX).")
    if len(data) == 0:
        raise _err("file_empty", 400, "The file is empty.", "الملف فارغ.")
    if len(data) > MAX_BYTES:
        raise _err("file_too_large", 413, f"The file is too large. The maximum size is {MAX_BYTES // (1024 * 1024)} MB.",
                   f"حجم الملف كبير جداً. الحد الأقصى {MAX_BYTES // (1024 * 1024)} ميجابايت.")
    ext = _extension(filename)
    if ext == "doc":
        raise _err("unsupported_type", 415, "Old .doc files are not supported. Please save the resume as DOCX or PDF.",
                   "ملفات .doc القديمة غير مدعومة. يرجى حفظ السيرة بصيغة DOCX أو PDF.")
    if ext not in ALLOWED:
        raise _err("unsupported_type", 415, "Unsupported file type. Please upload a PDF or DOCX resume.",
                   "نوع الملف غير مدعوم. يرجى رفع سيرة ذاتية بصيغة PDF أو DOCX.")
    declared = (content_type or "").split(";")[0].strip().lower()
    if declared not in GENERIC_TYPES and declared not in ALLOWED[ext]:
        raise _err("type_mismatch", 415, "The file type does not match its extension.", "نوع الملف لا يطابق امتداده.")
    head = data[:8]
    if ext == "pdf":
        if not data[:1024].lstrip(b"\x00\t\r\n ").startswith(b"%PDF-"):
            raise _err("type_mismatch", 415, "The file is not a real PDF.", "الملف ليس ملف PDF حقيقياً.")
    else:
        if head.startswith(b"\xd0\xcf\x11\xe0"):
            raise _err("unsupported_type", 415, "This looks like an old or password-protected Word file. Please save it as a plain DOCX or PDF.",
                       "يبدو أنه ملف Word قديم أو محمي بكلمة مرور. يرجى حفظه بصيغة DOCX أو PDF عادية.")
        if not head.startswith(b"PK\x03\x04"):
            raise _err("type_mismatch", 415, "The file is not a real DOCX document.", "الملف ليس مستند DOCX حقيقياً.")
    return ext


def _unavailable() -> ResumeError:
    return _err("parser_unavailable", 503, "Reading resumes is temporarily unavailable on the server. Please try again later.",
                "قراءة السير الذاتية غير متاحة مؤقتاً على الخادم. يرجى المحاولة لاحقاً.")


def _extract_pdf(data: bytes):
    try:
        import pdfplumber
    except ImportError:                                   # a missing dependency is a server problem, not a bad file
        logger.error("resume parsing unavailable: pdfplumber is not installed")
        raise _unavailable() from None
    parts = []
    try:
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            total_pages = len(pdf.pages)
            if total_pages == 0:
                raise _err("unreadable", 422, "The PDF has no pages.", "ملف PDF لا يحتوي على صفحات.")
            for page in pdf.pages[:MAX_PAGES]:
                parts.append(page.extract_text() or "")
    except ResumeError:
        raise
    except Exception as exc:  # noqa: BLE001
        probe = f"{type(exc).__name__} {exc} {getattr(exc, 'args', '')}".lower()
        if "password" in probe or "encrypt" in probe:
            raise _err("encrypted", 422, "This PDF is password-protected. Please upload an unprotected copy.",
                       "هذا الملف محمي بكلمة مرور. يرجى رفع نسخة غير محمية.") from None
        logger.warning("resume pdf extraction failed: %s", type(exc).__name__)      # class name only, never content
        raise _err("unreadable", 422, "We could not read this PDF. It may be damaged.", "تعذرت قراءة ملف PDF. قد يكون تالفاً.") from None
    return "\n".join(parts), total_pages, total_pages > MAX_PAGES


_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"


def _docx_part_text(xml: bytes) -> str:
    """Text of one WordprocessingML part, paragraph by paragraph (tables and text boxes included, in document order)."""
    import xml.etree.ElementTree as ET
    head = xml[:4096].lower()
    if b"<!doctype" in head or b"<!entity" in xml[:65536].lower():      # no DTDs: blocks entity-expansion attacks
        raise _err("unreadable", 422, "This document uses unsupported content.", "يستخدم هذا المستند محتوى غير مدعوم.")
    root = ET.fromstring(xml)
    skip = set()
    for fallback in root.iter(f"{_MC}Fallback"):                         # the duplicate of a text box kept for old readers
        skip.update(id(e) for e in fallback.iter())
    lines = []
    for para in root.iter(f"{_W}p"):
        if id(para) in skip:
            continue
        buf = []
        for el in para.iter():
            if el.tag == f"{_W}t" and el.text:
                buf.append(el.text)
            elif el.tag in (f"{_W}tab", f"{_W}br", f"{_W}cr"):
                buf.append(" ")
        line = "".join(buf).strip()
        if line:
            lines.append(line)
    return "\n".join(lines)


def _extract_docx(data: bytes):
    """DOCX text with the standard library only (zip + XML): no extra dependency, no macros, nothing executed."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            infos = zf.infolist()
            if len(infos) > MAX_ZIP_ENTRIES or sum(i.file_size for i in infos) > MAX_ZIP_UNCOMPRESSED:
                raise _err("unreadable", 422, "This document is too complex to analyse safely.", "هذا المستند معقد جداً ولا يمكن تحليله بأمان.")
            names = {i.filename for i in infos}
            if "word/document.xml" not in names:
                raise _err("type_mismatch", 415, "The file is not a real DOCX document.", "الملف ليس مستند DOCX حقيقياً.")
            # headers first: many CV templates put the name and contact details there
            order = sorted(n for n in names if n.startswith("word/header") and n.endswith(".xml")) + ["word/document.xml"]                 + sorted(n for n in names if n.startswith("word/footer") and n.endswith(".xml"))
            texts = []
            for name in order:
                if zf.getinfo(name).file_size > 20 * 1024 * 1024:
                    raise _err("unreadable", 422, "This document is too complex to analyse safely.", "هذا المستند معقد جداً ولا يمكن تحليله بأمان.")
                texts.append(_docx_part_text(zf.read(name)))
    except ResumeError:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("resume docx extraction failed: %s", type(exc).__name__)     # class name only, never content
        raise _err("unreadable", 422, "We could not read this document. It may be damaged.", "تعذرت قراءة المستند. قد يكون تالفاً.") from None
    text = "\n".join(t for t in texts if t)
    return text, max(1, round(len(text.split()) / 450)), False


def extract_resume(data: Optional[bytes], filename: Optional[str], content_type: Optional[str] = None) -> ExtractedResume:
    kind = validate_upload(data, filename, content_type)
    text, pages, truncated = _extract_pdf(data) if kind == "pdf" else _extract_docx(data)
    text = clean_text(text)
    if len(text) > MAX_TEXT_CHARS:
        text, truncated = text[:MAX_TEXT_CHARS], True
    if len(text) < MIN_TEXT_CHARS:
        if kind == "pdf":
            raise _err("no_text", 422, "No readable text was found. This may be a scanned image. Please upload a text-based PDF or a DOCX.",
                       "لم يتم العثور على نص مقروء. قد يكون الملف صورة ممسوحة. يرجى رفع PDF نصي أو DOCX.")
        raise _err("no_text", 422, "The document contains too little text to analyse.", "يحتوي المستند على نص قليل جداً للتحليل.")
    return ExtractedResume(text=text, kind=kind, pages=pages, truncated=truncated)
