"""
AI Interview Preparation (deterministic, explainable, stateless).

A candidate picks a target role, an interview type (technical, HR or mixed) and a level. The server picks questions
from the reviewed bank (services/ai/interview_bank.py), asks them ONE AT A TIME, and scores each typed answer against
visible, job-relevant criteria, then gives feedback, what was covered and missed, an outline of a strong answer, and
finally a practice summary. No language model is involved, so nothing is invented and the same answer always gets the
same score.

Privacy: the server keeps no interview session. The browser holds the plan and the results; each request carries only
what that step needs, and answers are never stored or logged (the usage log has counters only).

Practice scores are NOT hiring assessments and are labelled that way everywhere.

Message protocol (JSON string sent through the AI gateway, feature "interview_prep", candidates only):
    {"action": "roles"}
    {"action": "start",  "roleKey": "python_developer" | null, "title": "Junior Python Developer",
                         "mode": "technical" | "hr" | "mixed", "level": "junior|mid|senior" (optional),
                         "count": 3..8, "seed": int, "exclude": [question ids]}
    {"action": "answer", "plan": [ids], "index": 0, "answer": "text", "title": "...", "skip": false}
    {"action": "summary", "plan": [ids], "results": [{"id", "score", "criteria": {key: 0-100}, "missed": [labels], "skipped": bool}],
                          "title": "..."}
"""
import json
import logging
import random
import re
from typing import Dict, List, Optional, Tuple

from services.ai.interview_bank import (
    GENERIC_TECHNICAL, HR_QUESTIONS, QUESTIONS, ROLES, TECHNICAL, detect_level, detect_role, role_label,
)
from services.ai.job_search import _has_phrase, normalize

logger = logging.getLogger("faeda.ai.interview")

MODES = ("technical", "hr", "mixed")
LEVELS = ("junior", "mid", "senior")
MIN_COUNT, MAX_COUNT, DEFAULT_COUNT = 3, 8, 5
ANSWER_MAX_CHARS = 2000
AR_RE = re.compile(r"[؀-ۿ]")
LA_RE = re.compile(r"[A-Za-z]")

DISCLAIMER = {
    "en": "This is practice only. Practice scores are not a real hiring assessment and do not predict any employer's decision.",
    "ar": "هذا تدريب فقط. درجات التدريب ليست تقييماً توظيفياً حقيقياً ولا تتنبأ بقرار أي جهة توظيف.",
}

WEIGHTS_TECH = {"concepts": 50, "depth": 20, "clarity": 15, "examples": 15}
WEIGHTS_HR = {"structure": 30, "relevance": 30, "specificity": 25, "clarity": 15}
CRITERIA_LABELS = {
    "concepts": ("Technical accuracy and coverage", "الدقة والتغطية التقنية"),
    "depth": ("Depth and completeness", "العمق والاكتمال"),
    "clarity": ("Clarity", "الوضوح"),
    "examples": ("Practical examples", "الأمثلة العملية"),
    "structure": ("Structure (STAR where it fits)", "البنية (STAR عند الحاجة)"),
    "relevance": ("Relevance to the question", "الصلة بالسؤال"),
    "specificity": ("Specific details and results", "التفاصيل والنتائج المحددة"),
}
BANDS = [(80, ("Strong", "قوي")), (65, ("Good", "جيد")), (45, ("Fair", "مقبول")), (0, ("Needs practice", "يحتاج إلى تدريب"))]


def _t(lang: str, en: str, ar: str) -> str:
    return ar if lang == "ar" else en


def band(score: int, lang: str) -> str:
    return next(lab[1 if lang == "ar" else 0] for lo, lab in BANDS if score >= lo)


# ----------------------------------------------------------------- choosing questions
def _eligible(items: List[dict], level: str) -> List[dict]:
    """Questions for the level, hardest-fitting first: junior -> junior; mid -> mid then junior; senior -> senior, mid, junior."""
    order = {"junior": ["junior"], "mid": ["mid", "junior"], "senior": ["senior", "mid", "junior"]}[level]
    out: List[dict] = []
    for lv in order:
        out += [q for q in items if q["level"] == lv]
    return out


def _pick(rng: random.Random, pool: List[dict], n: int, exclude: set) -> List[dict]:
    """n questions, filling from the preferred level tier first (the pool is already ordered by tier), shuffled within a tier."""
    fresh = [q for q in pool if q["id"] not in exclude]
    source = fresh if len(fresh) >= n else pool          # everything was practised: allow repeats rather than run dry
    tiers: List[List[dict]] = []
    for q in source:
        if not tiers or tiers[-1][0]["level"] != q["level"]:
            tiers.append([])
        tiers[-1].append(q)
    out: List[dict] = []
    for tier in tiers:
        tier = list(tier)
        rng.shuffle(tier)
        out += tier
        if len(out) >= n:
            break
    return out[:n]


def select_plan(role_key: Optional[str], level: str, mode: str, count: int, seed: int, exclude: List[str]) -> List[str]:
    rng = random.Random(f"{role_key}|{level}|{mode}|{seed}")
    skip = {x for x in exclude if isinstance(x, str)}
    tech_pool = _eligible(TECHNICAL[role_key], level) if role_key in TECHNICAL else list(GENERIC_TECHNICAL)
    hr_pool = list(HR_QUESTIONS)
    if mode == "technical":
        chosen = _pick(rng, tech_pool, count, skip)
    elif mode == "hr":
        chosen = _pick(rng, hr_pool, count, skip)
    else:
        n_tech = max(1, round(count * 0.6))
        tech = _pick(rng, tech_pool, n_tech, skip)
        hrq = _pick(rng, hr_pool, count - len(tech), skip)
        chosen = []
        for i in range(max(len(tech), len(hrq))):               # alternate technical / HR, technical first
            if i < len(tech):
                chosen.append(tech[i])
            if i < len(hrq):
                chosen.append(hrq[i])
    # "Tell me about yourself" always opens an interview
    chosen.sort(key=lambda q: 0 if q["id"] == "hr-01" else 1)
    return [q["id"] for q in chosen]


def _question_view(qid: str, number: int, total: int, lang: str, title: str) -> dict:
    q = QUESTIONS[qid]
    text = (q["text_ar"] if lang == "ar" and q.get("text_ar") else q["text_en"]).replace("{role}", title or "this role")
    if q["type"] == "technical":
        guidance = _t(lang, "Aim for 3–6 sentences: define the idea, explain how it works and add a short example.",
                      "اكتب من 3 إلى 6 جمل: عرّف الفكرة، اشرح كيف تعمل، وأضف مثالاً قصيراً.")
    elif q.get("star"):
        guidance = _t(lang, "Use the STAR method: Situation, Task, your Actions, and the Result (numbers help).",
                      "استخدم طريقة STAR: الموقف، المهمة، ما فعلته، والنتيجة (الأرقام تفيد).")
    else:
        guidance = _t(lang, "Keep it focused: 3–5 sentences with one concrete example.", "اجعل إجابتك مركّزة: من 3 إلى 5 جمل مع مثال واحد محدد.")
    return {"id": qid, "number": number, "total": total, "type": q["type"], "topic": q["topic"], "level": q["level"],
            "text": text, "guidance": guidance, "language": "ar" if (lang == "ar" and q.get("text_ar")) else "en"}


# ----------------------------------------------------------------- reading an answer
def _clean(text: str) -> str:
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(text or ""))
    return " ".join(text.split())[:ANSWER_MAX_CHARS] if "\n" not in text else re.sub(r"[ \t]+", " ", text).strip()[:ANSWER_MAX_CHARS]


def _tokens(text: str) -> List[str]:
    return re.findall(r"[\w'’؀-ۿ]+", text.lower())


def _sentences(text: str) -> List[str]:
    parts = [p.strip() for p in re.split(r"(?<=[.!?؟])\s+|\n+", text) if p.strip()]
    return parts


def _hit(norm_text: str, raw: str, tokens: List[str], syn: str) -> bool:
    if AR_RE.search(syn):
        ns = normalize(syn)
        return _has_phrase(norm_text, ns) or ns in norm_text
    if re.search(r"[^a-z0-9 ]", syn) or " " in syn.strip():
        return syn.strip() in raw
    if len(syn) >= 5:
        return any(t.startswith(syn) for t in tokens)          # stems: "priorit" matches "prioritise"
    return syn in tokens


def concepts_covered(question: dict, text: str) -> Tuple[List[int], List[int]]:
    raw = text.lower()
    norm = normalize(text)
    toks = _tokens(text)
    covered, missed = [], []
    for i, (_en, _ar, syns) in enumerate(question["concepts"]):
        (covered if any(_hit(norm, raw, toks, s) for s in syns) else missed).append(i)
    return covered, missed


STAR_MARKERS = {
    "situation": ("when i", "at my", "during", "last year", "in my previous", "in my last", "once", "while i", "in a project", "at university",
                  "our team", "we had", "there was", "عندما", "خلال", "في مشروع", "في الجامعة", "في عملي", "كنت أعمل", "في مرة", "كان لدينا"),
    "task": ("my task", "i was responsible", "i needed to", "i had to", "the goal", "my goal", "needed to", "was asked", "was assigned", "challenge was",
             "كانت مهمتي", "كنت مسؤول", "كان علي", "المطلوب", "هدفنا", "طلب مني"),
    "action": ("i decided", "i started", "i created", "i built", "i organi", "i asked", "i wrote", "i planned", "i talked", "i worked", "i led", "i set up",
               "i developed", "i designed", "so i", "i took", "i fixed", "قررت", "بدأت", "قمت", "نفذت", "طورت", "صممت", "نظمت", "أنشأت", "تواصلت"),
    "result": ("as a result", "result", "outcome", "improved", "reduced", "increased", "achieved", "delivered", "learned", "in the end", "finally",
               "successfully", "saved", "النتيجة", "نتيجة", "تحسن", "حققنا", "أنجزنا", "تعلمت", "في النهاية", "نجح", "خفضت", "رفعت"),
}
STAR_WEIGHT = {"situation": 0.2, "task": 0.2, "action": 0.35, "result": 0.25}
EXAMPLE_MARKERS = ("for example", "for instance", "e.g", "such as", "like when", "in my project", "i used", "i built", "when i", "once ",
                   "مثلا", "على سبيل المثال", "مثل", "في مشروع", "استخدمت")
DONT_KNOW = ("i don't know", "i dont know", "no idea", "i do not know", "not sure", "لا أعرف", "لا اعرف", "ما أعرف", "ما اعرف", "مش عارف")
CONNECTORS = ("because", "so that", "therefore", "first", "then", "after", "finally", "however", "for example", "as a result",
              "لأن", "ثم", "بعد ذلك", "أولا", "أولاً", "لذلك", "في النهاية", "لكن")


def _specifics(text: str) -> int:
    n = len(re.findall(r"\d", text)) and len(re.findall(r"\d+(?:[.,]\d+)?%?", text))
    caps = len(re.findall(r"(?<![.!?]\s)(?<!^)\b[A-Z][a-zA-Z]{2,}\b", text))
    markers = sum(1 for m in EXAMPLE_MARKERS if m in text.lower())
    code = len(re.findall(r"[\w]+\(|\.\w+\(|\[.*\]|==|=>|`", text))
    return n + min(caps, 3) + markers + min(code, 2)


def _clarity(text: str, tokens: List[str], sentences: List[str]) -> float:
    if not tokens:
        return 0.0
    avg = len(tokens) / max(len(sentences), 1)
    score = 0.0
    score += 0.4 if len(sentences) >= 2 else 0.15
    score += 0.3 if 5 <= avg <= 35 else (0.15 if avg <= 60 else 0.0)
    letters = [c for c in text if c.isalpha()]
    upper = sum(1 for c in letters if c.isupper())
    score += 0.15 if not letters or upper / len(letters) < 0.5 else 0.0
    score += 0.15 if len(set(tokens)) / len(tokens) >= 0.5 else 0.0
    return min(1.0, score)


def _depth(words: int) -> float:
    if words < 15:
        return 0.1
    if words < 30:
        return 0.5
    if words < 60:
        return 0.8
    return 1.0 if words <= 220 else 0.7


def _flags(text: str, tokens: List[str]) -> List[str]:
    flags = []
    low = text.lower()
    if len(tokens) < 6:
        flags.append("too_short")
    if any(p in low for p in DONT_KNOW) and len(tokens) < 40:
        flags.append("dont_know")
    letters = sum(c.isalpha() for c in text)
    if len(tokens) >= 4 and (letters / max(len(text.replace(" ", "")), 1) < 0.6 or len(set(tokens)) / len(tokens) < 0.3):
        flags.append("unclear")
    return flags


# ----------------------------------------------------------------- evaluation
def evaluate(qid: str, answer: str, lang: str = "en", title: str = "") -> dict:
    lang = "ar" if lang == "ar" else "en"
    q = QUESTIONS[qid]
    text = _clean(answer)
    tokens = _tokens(text)
    sents = _sentences(text)
    words = len(tokens)
    arabic = len(AR_RE.findall(text)) > len(LA_RE.findall(text))
    flags = _flags(text, tokens)
    technical = q["type"] == "technical"
    weights = dict(WEIGHTS_TECH if technical else WEIGHTS_HR)
    vals: Dict[str, float] = {}
    notes: Dict[str, str] = {}
    covered_labels: List[str] = []
    missed_labels: List[str] = []
    not_scored: Dict[str, str] = {}
    li = 1 if lang == "ar" else 0

    if q["concepts"]:
        cov, mis = concepts_covered(q, text)
        covered_labels = [q["concepts"][i][li] for i in cov]
        missed_labels = [q["concepts"][i][li] for i in mis]
    elif technical:
        not_scored["concepts"] = _t(lang, "This role has no curated answer points, so accuracy is not scored.", "لا توجد نقاط إجابة معتمدة لهذا الدور، لذلك لا تُحتسب الدقة.")

    if technical:
        if q["concepts"]:
            has_ar_syn = any(AR_RE.search(s) for _e, _a, syns in q["concepts"] for s in syns)
            if arabic and not has_ar_syn:
                not_scored["concepts"] = _t(lang, "Technical accuracy is checked against English terms, so an Arabic answer is not scored on it.",
                                            "تُفحص الدقة التقنية بمصطلحات إنجليزية، لذلك لا تُحتسب لإجابة عربية.")
                covered_labels, missed_labels = [], []
            else:
                vals["concepts"] = len(covered_labels) / len(q["concepts"])
        vals["depth"] = _depth(words)
        vals["clarity"] = _clarity(text, tokens, sents)
        spec = _specifics(text)
        vals["examples"] = 1.0 if spec >= 2 else (0.5 if spec == 1 else 0.0)
    else:
        if q.get("star"):
            low = text.lower()
            present = {k: any(m in low or normalize(m) in normalize(text) for m in marks) for k, marks in STAR_MARKERS.items()}
            vals["structure"] = sum(STAR_WEIGHT[k] for k, v in present.items() if v)
            notes["star_missing"] = ",".join(k for k, v in present.items() if not v)
        else:
            conn = sum(1 for c in CONNECTORS if c in text.lower())
            vals["structure"] = min(1.0, 0.4 * (len(sents) >= 3) + 0.3 * min(conn, 2) / 2 + 0.3 * (words >= 30))
        if q["concepts"]:
            vals["relevance"] = len(covered_labels) / len(q["concepts"])
        spec = _specifics(text)
        vals["specificity"] = 1.0 if spec >= 3 else (0.6 if spec == 2 else (0.3 if spec == 1 else 0.0))
        vals["clarity"] = _clarity(text, tokens, sents)

    scored = {k: v for k, v in vals.items() if k in weights}
    total_w = sum(weights[k] for k in scored)
    raw = round(100 * sum(weights[k] * scored[k] for k in scored) / total_w) if total_w else 0
    score = raw
    if "unclear" in flags:
        score = min(score, 10)
    elif "dont_know" in flags:
        score = min(score, 15)
    elif "too_short" in flags:
        score = min(score, 15)
    elif words < 12:
        score = min(score, 35)
    elif words < 20 and not technical:
        score = min(score, 45)

    # ---- explainable criteria
    shares = {}
    if total_w:
        exact = [100.0 * weights[k] / total_w for k in scored]
        floors = [int(v) for v in exact]
        for i in sorted(range(len(exact)), key=lambda i: -(exact[i] - floors[i]))[: 100 - sum(floors)]:
            floors[i] += 1
        shares = dict(zip(scored, floors))
    criteria = []
    for key in weights:
        if key in scored:
            v = scored[key]
            criteria.append({"key": key, "label": CRITERIA_LABELS[key][li], "weight": shares[key], "score": round(100 * v),
                             "status": "good" if v >= 0.75 else ("partial" if v >= 0.45 else "weak"), "comment": _comment(key, v, lang, q, words, covered_labels, missed_labels, notes)})
        else:
            criteria.append({"key": key, "label": CRITERIA_LABELS[key][li], "weight": 0, "score": None, "status": "not_scored",
                             "comment": not_scored.get(key, _t(lang, "Not scored for this question.", "غير محسوب لهذا السؤال."))})

    strengths, improvements = [], []
    star_gap = bool(q.get("star") and notes.get("star_missing"))
    for c in criteria:
        if c["status"] == "good" and not (c["key"] == "structure" and star_gap):
            strengths.append({"title": c["label"], "detail": c["comment"]})
        elif c["status"] in ("partial", "weak") or (c["key"] == "structure" and star_gap):
            improvements.append({"title": c["label"], "suggestion": _suggestion(c["key"], lang, missed_labels, words, notes)})
    if "too_short" in flags:
        improvements.insert(0, {"title": _t(lang, "Answer too short", "إجابة قصيرة جداً"),
                                "suggestion": _t(lang, "Write at least a few full sentences: answer directly, explain why or how, and add an example.",
                                                 "اكتب عدة جمل كاملة: أجب مباشرة، اشرح السبب أو الطريقة، وأضف مثالاً.")})
    if "dont_know" in flags:
        improvements.insert(0, {"title": _t(lang, "Saying “I don't know”", "قول «لا أعرف»"),
                                "suggestion": _t(lang, "It is fine not to know everything. Say what you do know, how you would find out (docs, asking, testing), and what you have tried.",
                                                 "لا بأس بعدم المعرفة. اذكر ما تعرفه، وكيف ستتعلم الباقي (الوثائق، السؤال، التجربة)، وما جربته.")})
    if "unclear" in flags:
        improvements.insert(0, {"title": _t(lang, "Answer unclear", "الإجابة غير واضحة"),
                                "suggestion": _t(lang, "The answer looks like random or repeated text. Write real sentences about the question.",
                                                 "تبدو الإجابة نصاً عشوائياً أو مكرراً. اكتب جملاً حقيقية تتعلق بالسؤال.")})
    return {
        "questionId": qid, "score": score, "label": band(score, lang), "criteria": criteria, "strengths": strengths[:4],
        "improvements": improvements[:5], "covered": covered_labels, "missed": missed_labels, "flags": flags,
        "hint": q["hint"], "words": words, "language": "ar" if arabic else "en", "disclaimer": DISCLAIMER[lang],
    }


def _comment(key: str, v: float, lang: str, q: dict, words: int, covered: List[str], missed: List[str], notes: Dict[str, str]) -> str:
    if key in ("concepts", "relevance"):
        total = len(covered) + len(missed)
        return _t(lang, f"You covered {len(covered)} of {total} expected points" + (f": {', '.join(covered[:3])}" if covered else ""),
                  f"غطيت {len(covered)} من {total} نقاط متوقعة" + (f": {'، '.join(covered[:3])}" if covered else ""))
    if key == "depth":
        return _t(lang, f"{words} words: " + ("a good level of detail" if v >= 0.75 else "short or too long for a strong answer"),
                  f"{words} كلمة: " + ("مستوى جيد من التفصيل" if v >= 0.75 else "قصيرة أو طويلة جداً لإجابة قوية"))
    if key == "clarity":
        return _t(lang, "Clear, readable sentences" if v >= 0.75 else "Could be clearer or better organised", "جمل واضحة ومقروءة" if v >= 0.75 else "يمكن أن تكون أوضح وأفضل تنظيماً")
    if key == "examples":
        return _t(lang, "Includes a concrete example or detail" if v >= 0.75 else "Little or no concrete example", "تتضمن مثالاً أو تفصيلاً محدداً" if v >= 0.75 else "مثال محدد قليل أو معدوم")
    if key == "specificity":
        return _t(lang, "Specific details, numbers or names" if v >= 0.75 else "Mostly general statements", "تفاصيل أو أرقام أو أسماء محددة" if v >= 0.75 else "عبارات عامة في الغالب")
    if key == "structure":
        miss = [m for m in notes.get("star_missing", "").split(",") if m]
        names = {"situation": ("Situation", "الموقف"), "task": ("Task", "المهمة"), "action": ("Action", "الإجراء"), "result": ("Result", "النتيجة")}
        if q.get("star"):
            return _t(lang, "All STAR parts are present" if not miss else "Missing STAR parts: " + ", ".join(names[m][0] for m in miss),
                      "جميع عناصر STAR موجودة" if not miss else "عناصر STAR الناقصة: " + "، ".join(names[m][1] for m in miss))
        return _t(lang, "Well organised" if v >= 0.75 else "Add a clearer order: point, reason, example", "منظمة جيداً" if v >= 0.75 else "أضف ترتيباً أوضح: الفكرة، السبب، المثال")
    return ""


def _suggestion(key: str, lang: str, missed: List[str], words: int, notes: Dict[str, str]) -> str:
    if key in ("concepts", "relevance"):
        if missed:
            return _t(lang, "Also consider mentioning: " + "; ".join(missed[:3]) + ".", "فكّر أيضاً في ذكر: " + "؛ ".join(missed[:3]) + ".")
        return _t(lang, "Answer the question more directly.", "أجب عن السؤال بشكل أكثر مباشرة.")
    if key == "depth":
        return _t(lang, "Aim for about 60–150 words: state the idea, explain how or why, then add an example." if words < 60 else "Tighten the answer to the key points (about 60–150 words).",
                  "استهدف نحو 60–150 كلمة: اذكر الفكرة، اشرح كيف أو لماذا، ثم أضف مثالاً." if words < 60 else "اختصر الإجابة في النقاط الأساسية (نحو 60–150 كلمة).")
    if key == "clarity":
        return _t(lang, "Start with the direct answer, then use short sentences (one idea each).", "ابدأ بالإجابة المباشرة ثم استخدم جملاً قصيرة (فكرة في كل جملة).")
    if key == "examples":
        return _t(lang, "Add a concrete example: a small project, a code snippet or a real situation where you used it.", "أضف مثالاً محدداً: مشروعاً صغيراً أو مقطع شيفرة أو موقفاً حقيقياً استخدمته فيه.")
    if key == "specificity":
        return _t(lang, "Add specifics: numbers, tools, names, and what changed because of your work.", "أضف تفاصيل: أرقاماً وأدوات وأسماء وما الذي تغيّر بسبب عملك.")
    if key == "structure":
        miss = [m for m in notes.get("star_missing", "").split(",") if m]
        names = {"situation": ("the Situation (when/where)", "الموقف (متى وأين)"), "task": ("your Task or goal", "مهمتك أو هدفك"),
                 "action": ("the Actions you took (use “I”)", "الإجراءات التي اتخذتها (استخدم «أنا»)"), "result": ("the Result, ideally with numbers", "النتيجة، ويفضل بالأرقام")}
        if miss:
            return _t(lang, "Add " + ", ".join(names[m][0] for m in miss) + ".", "أضف " + "، ".join(names[m][1] for m in miss) + ".")
        return _t(lang, "Organise it as: main point, reason, example.", "نظّمها هكذا: الفكرة الرئيسية، السبب، المثال.")
    return ""


# ----------------------------------------------------------------- summary
def summarize(plan: List[str], results: List[dict], lang: str, title: str) -> dict:
    lang = "ar" if lang == "ar" else "en"
    li = 1 if lang == "ar" else 0
    rows = []
    sums: Dict[str, List[int]] = {}
    missed_count: Dict[str, int] = {}
    for r in results:
        qid = r.get("id")
        if qid not in QUESTIONS or qid not in plan:
            continue
        q = QUESTIONS[qid]
        skipped = bool(r.get("skipped"))
        score = None if skipped else max(0, min(100, int(r.get("score", 0))))
        rows.append({"id": qid, "topic": q["topic"], "type": q["type"], "score": score, "skipped": skipped,
                     "label": band(score, lang) if score is not None else _t(lang, "Skipped", "تم التخطي"),
                     "text": (q["text_ar"] if lang == "ar" and q.get("text_ar") else q["text_en"]).replace("{role}", title or "this role")})
        if skipped:
            continue
        for k, v in (r.get("criteria") or {}).items():
            if k in CRITERIA_LABELS and isinstance(v, (int, float)):
                sums.setdefault(k, []).append(max(0, min(100, int(v))))
        valid = {c[li] for c in q["concepts"]}
        for m in r.get("missed") or []:
            if isinstance(m, str) and m in valid:
                missed_count[m] = missed_count.get(m, 0) + 1
    answered = [r["score"] for r in rows if r["score"] is not None]
    overall = round(sum(answered) / len(answered)) if answered else 0
    avg = {k: round(sum(v) / len(v)) for k, v in sums.items()}
    strengths = [{"key": k, "label": CRITERIA_LABELS[k][li], "score": v} for k, v in sorted(avg.items(), key=lambda kv: -kv[1]) if v >= 70][:3]
    focus = [{"key": k, "label": CRITERIA_LABELS[k][li], "score": v, "tip": _suggestion(k, lang, [], 0, {})} for k, v in sorted(avg.items(), key=lambda kv: kv[1]) if v < 65][:3]
    topics = [m for m, _n in sorted(missed_count.items(), key=lambda kv: -kv[1])][:6]
    steps = []
    if topics:
        steps.append(_t(lang, "Review these points that came up as missing: " + "; ".join(topics) + ".", "راجع هذه النقاط التي ظهرت ناقصة: " + "؛ ".join(topics) + "."))
    for f in focus[:2]:
        steps.append(f["tip"])
    if len(answered) < len(rows):
        steps.append(_t(lang, "Try the questions you skipped: practising them is where the learning is.", "جرّب الأسئلة التي تخطيتها: التدرب عليها هو أفضل تعلم."))
    steps.append(_t(lang, "Practise again with a new set of questions and compare your results.", "تدرب مجدداً بمجموعة أسئلة جديدة وقارن نتائجك."))
    return {
        "overall": overall, "label": band(overall, lang) if answered else "", "answered": len(answered), "total": len(rows), "questions": rows,
        "strengths": strengths, "focus": focus, "reviewTopics": topics, "nextSteps": steps[:5],
        "disclaimer": DISCLAIMER[lang],
    }


# ----------------------------------------------------------------- the gateway entry point
def _roles_payload(lang: str) -> dict:
    li = 1 if lang == "ar" else 0
    return {"roles": [{"key": k, "label": v["label"][li], "technicalQuestions": len(TECHNICAL[k])} for k, v in ROLES.items()],
            "modes": list(MODES), "levels": list(LEVELS), "counts": [3, 5, 8], "hrQuestions": len(HR_QUESTIONS)}


def _bad(lang: str, text: str, ar: str) -> Tuple[str, dict]:
    return _t(lang, text, ar), {"type": "interview_prep", "action": "error", "status": "invalid_request", "disclaimer": DISCLAIMER[lang]}


def handle(actor, message: Optional[str]) -> Tuple[str, dict]:
    lang = "ar" if getattr(actor, "language", "en") == "ar" else "en"
    try:
        body = json.loads(message or "")
    except (TypeError, ValueError):
        body = None
    if not isinstance(body, dict):
        return _bad(lang, "Invalid interview request.", "طلب مقابلة غير صالح.")
    action = body.get("action")
    title = " ".join(str(body.get("title") or "").replace("{", "").replace("}", "").split())[:120]

    if action == "roles":
        return _t(lang, "Choose a role to practise.", "اختر دوراً للتدرب."), {"type": "interview_prep", "action": "roles", "status": "ok",
                                                                            "disclaimer": DISCLAIMER[lang], **_roles_payload(lang)}

    if action == "start":
        mode = body.get("mode") if body.get("mode") in MODES else "mixed"
        key = body.get("roleKey") if body.get("roleKey") in ROLES else None
        if key is None and title:
            key = detect_role(title)
        if key is None and not title:
            return _bad(lang, "Please choose or type a target role.", "يرجى اختيار أو كتابة الدور المستهدف.")
        level = body.get("level") if body.get("level") in LEVELS else detect_level(title)
        try:
            count = max(MIN_COUNT, min(MAX_COUNT, int(body.get("count") or DEFAULT_COUNT)))
            seed = int(body.get("seed") or 0)
        except (TypeError, ValueError):
            return _bad(lang, "Invalid interview settings.", "إعدادات المقابلة غير صالحة.")
        exclude = body.get("exclude") if isinstance(body.get("exclude"), list) else []
        plan = select_plan(key, level, mode, count, seed, exclude[:60])
        label = role_label(key, lang, title) if key else (title or role_label("", lang))
        shown_title = title if (key is None or not title) else label
        session = {"roleKey": key, "roleLabel": label, "title": shown_title if key is None else label, "level": level, "mode": mode,
                   "total": len(plan), "plan": plan, "generic": key is None and mode != "hr"}
        first = _question_view(plan[0], 1, len(plan), lang, session["title"])
        text = _t(lang, f"Mock interview for {label}: {len(plan)} questions, one at a time.", f"مقابلة تجريبية لوظيفة {label}: {len(plan)} أسئلة، سؤال واحد في كل مرة.")
        return text, {"type": "interview_prep", "action": "start", "status": "ok", "session": session, "question": first, "disclaimer": DISCLAIMER[lang],
                      "note": _t(lang, "No curated technical questions exist for this exact role, so the technical questions are general ones about the role.",
                                 "لا توجد أسئلة تقنية معتمدة لهذا الدور تحديداً، لذلك الأسئلة التقنية عامة عن الدور.") if session["generic"] else ""}

    plan = body.get("plan")
    if not (isinstance(plan, list) and 1 <= len(plan) <= MAX_COUNT and all(isinstance(x, str) and x in QUESTIONS for x in plan)):
        return _bad(lang, "Invalid interview session.", "جلسة المقابلة غير صالحة.")

    if action == "answer":
        try:
            index = int(body.get("index"))
        except (TypeError, ValueError):
            index = -1
        if not 0 <= index < len(plan):
            return _bad(lang, "Invalid question number.", "رقم السؤال غير صالح.")
        skipped = bool(body.get("skip"))
        data: dict = {"type": "interview_prep", "action": "answer", "status": "ok", "index": index, "skipped": skipped, "disclaimer": DISCLAIMER[lang]}
        if skipped:
            data["evaluation"] = None
            text = _t(lang, "Question skipped.", "تم تخطي السؤال.")
        else:
            answer = body.get("answer")
            if not isinstance(answer, str) or not answer.strip():
                return _bad(lang, "Please type an answer first.", "يرجى كتابة إجابة أولاً.")
            data["evaluation"] = evaluate(plan[index], answer, lang, title)
            text = _t(lang, f"Practice score: {data['evaluation']['score']}/100 ({data['evaluation']['label']}). This is not a hiring assessment.",
                      f"درجة التدريب: {data['evaluation']['score']}/100 ({data['evaluation']['label']}). هذا ليس تقييماً توظيفياً.")
        nxt = index + 1
        data["next"] = _question_view(plan[nxt], nxt + 1, len(plan), lang, title) if nxt < len(plan) else None
        data["finished"] = nxt >= len(plan)
        return text, data

    if action == "summary":
        results = body.get("results")
        if not isinstance(results, list) or len(results) > MAX_COUNT:
            return _bad(lang, "Invalid results.", "نتائج غير صالحة.")
        summary = summarize(plan, [r for r in results if isinstance(r, dict)], lang, title)
        text = _t(lang, f"Practice summary: {summary['overall']}/100 across {summary['answered']} answered question(s). This is not a hiring assessment.",
                  f"ملخص التدريب: {summary['overall']}/100 عبر {summary['answered']} سؤال تمت الإجابة عنه. هذا ليس تقييماً توظيفياً.")
        return text, {"type": "interview_prep", "action": "summary", "status": "ok", "summary": summary, "disclaimer": DISCLAIMER[lang]}

    return _bad(lang, "Unknown interview action.", "إجراء مقابلة غير معروف.")


# ----------------------------------------------------------------- orchestrator feature
INTERVIEW_PREP = "interview_prep"


def _direct(actor, message):
    from services.ai.orchestrator import DirectAnswer
    try:
        text, data = handle(actor, message)
    except Exception:  # noqa: BLE001 - never fall through to the model; never log the answer
        logger.exception("interview preparation failed")
        text = "Interview practice is temporarily unavailable. Please try again. / التدريب على المقابلات غير متاح مؤقتاً."
        data = {"type": "interview_prep", "action": "error", "status": "error"}
    return DirectAnswer(text=text, data=data, model="faeda-interview-prep")


def register_interview_prep(orchestrator) -> None:
    from services.ai.orchestrator import AIFeature

    orchestrator.register_feature(AIFeature(
        name=INTERVIEW_PREP,
        description="Mock interview practice with questions asked one at a time and feedback on typed answers (practice only)",
        system_prompt="Interview preparation is produced by the server from a reviewed question bank; the model is not used.",
        allowed_roles=frozenset({"candidate"}),
        tool_names=(),
        max_output_tokens=200,
        message_aware=True,
        direct_answer=_direct,
    ))
