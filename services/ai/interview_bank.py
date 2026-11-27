"""
Curated interview question bank for FAEDA's AI Interview Preparation.

Every question carries what a good answer should cover: a list of CONCEPTS (each with accepted wordings, so a
candidate is credited for the idea, not for one exact phrase) and a short outline of a strong answer shown AFTER the
candidate has answered. Questions are fixed, reviewed content (never invented by a model), so practice is repeatable,
the feedback is explainable and a score always traces back to visible criteria.

  technical questions: role specific, tagged junior / mid / senior
  HR (behavioural) questions: shared by all roles, bilingual (Arabic and English)

Concept tuple: (label_en, label_ar, (accepted wordings...)). A wording containing a symbol such as ".items()" is
matched as raw text; plain words are matched as whole words/phrases.
"""
from typing import Dict, List, Optional, Tuple

Concept = Tuple[str, str, Tuple[str, ...]]


def C(en: str, ar: str, *words: str) -> Concept:
    return (en, ar, tuple(w.lower() for w in words))


def Q(id: str, level: str, topic: str, text: str, concepts: List[Concept], hint: str) -> dict:
    return {"id": id, "type": "technical", "level": level, "topic": topic, "text_en": text, "text_ar": None,
            "concepts": concepts, "hint": hint}


ROLES: Dict[str, dict] = {
    "python_developer": {"label": ("Python Developer", "مطور بايثون")},
    "frontend_developer": {"label": ("Frontend Developer", "مطور واجهات أمامية")},
    "backend_developer": {"label": ("Backend Developer", "مطور أنظمة خلفية")},
    "data_analyst": {"label": ("Data Analyst", "محلل بيانات")},
    "qa_engineer": {"label": ("QA / Test Engineer", "مهندس جودة واختبار")},
    "digital_marketer": {"label": ("Digital Marketing Specialist", "أخصائي تسويق رقمي")},
    "accountant": {"label": ("Accountant", "محاسب")},
    "customer_support": {"label": ("Customer Support Specialist", "أخصائي خدمة عملاء")},
    "project_manager": {"label": ("Project Manager", "مدير مشاريع")},
}

# Words in a target job title that point to a role in the bank (checked in order).
ROLE_KEYWORDS: List[Tuple[str, Tuple[str, ...]]] = [
    ("python_developer", ("python", "django", "flask", "fastapi")),
    ("frontend_developer", ("frontend", "front end", "react", "angular", "vue", "javascript", "web developer", "ui developer")),
    ("backend_developer", ("backend", "back end", "java", "node", "php", ".net", "api developer", "software engineer", "software developer", "developer", "programmer", "مطور", "مبرمج")),
    ("data_analyst", ("data analyst", "data analysis", "analytics", "business intelligence", "bi ", "محلل بيانات", "تحليل البيانات")),
    ("qa_engineer", ("qa", "quality assurance", "tester", "test engineer", "testing", "مختبر", "اختبار")),
    ("digital_marketer", ("marketing", "seo", "social media", "digital marketing", "content", "تسويق")),
    ("accountant", ("accountant", "accounting", "finance", "financial", "auditor", "bookkeeper", "محاسب", "مالي")),
    ("customer_support", ("customer service", "customer support", "help desk", "call center", "support specialist", "خدمة العملاء", "دعم العملاء")),
    ("project_manager", ("project manager", "project management", "scrum", "product owner", "program manager", "مدير مشاريع", "مدير مشروع")),
]

TECHNICAL: Dict[str, List[dict]] = {
    "python_developer": [
        Q("py-01", "junior", "Data structures", "What is the difference between a list and a tuple in Python, and when would you use each?", [
            C("mutable vs immutable", "قابل للتعديل مقابل غير قابل", "mutable", "immutable", "can be changed", "cannot be changed", "can't be changed", "cannot be modified", "read only", "قابلة للتعديل", "غير قابلة للتعديل"),
            C("tuples are hashable / usable as dict keys", "التوبل قابل للتجزئة", "hashable", "dictionary key", "dict key", "as a key", "set of tuples"),
            C("fixed data vs changing collections", "بيانات ثابتة مقابل مجموعات متغيرة", "fixed", "constant", "records", "coordinates", "collection that changes", "grow", "append"),
            C("tuples are lighter / slightly faster", "التوبل أخف وأسرع قليلاً", "faster", "less memory", "memory", "lightweight", "performance"),
        ], "Lists are mutable (append, remove) and suit collections that change; tuples are immutable, hashable (usable as dict keys), slightly lighter, and suit fixed records such as coordinates."),
        Q("py-02", "junior", "Data structures", "What is a Python dictionary, and how would you loop over its keys and values?", [
            C("key-value pairs", "أزواج مفتاح وقيمة", "key value", "key-value", "keys and values", "pairs", "mapping"),
            C("looping with .items()", "التكرار باستخدام items", ".items()", "items()", "for key, value", "for k, v", "for k,v"),
            C("fast lookup by key (hash table)", "بحث سريع بالمفتاح", "hash", "fast lookup", "o(1)", "constant time", "lookup"),
            C("keys are unique", "المفاتيح فريدة", "unique", "no duplicate", "duplicate keys"),
        ], "A dict maps unique, hashable keys to values with fast lookup. Loop with `for key, value in data.items():`; use `.keys()` or `.values()` for one side."),
        Q("py-03", "junior", "Environment", "What is a virtual environment and why would you use one?", [
            C("isolated project dependencies", "عزل مكتبات المشروع", "isolated", "isolate", "separate", "own packages", "per project", "per-project"),
            C("avoids version conflicts", "تجنب تعارض الإصدارات", "conflict", "different versions", "version"),
            C("venv / virtualenv tooling", "أدوات venv", "venv", "virtualenv", "virtual env", "conda", "pipenv", "poetry"),
            C("pip and requirements.txt", "pip وملف المتطلبات", "requirements.txt", "pip install", "pip freeze", "requirements"),
        ], "It gives each project its own Python and packages (python -m venv .venv), avoiding version conflicts; pin dependencies in requirements.txt so others can reproduce the setup."),
        Q("py-04", "junior", "Error handling", "How do you handle errors in Python? Describe try, except and finally, and give an example.", [
            C("try / except blocks", "كتل try وexcept", "try", "except", "catch"),
            C("catching specific exceptions", "التقاط استثناءات محددة", "specific exception", "valueerror", "keyerror", "filenotfounderror", "zerodivisionerror", "typeerror", "ioerror"),
            C("finally for clean-up", "finally للتنظيف", "finally", "clean up", "cleanup", "always runs", "close the file", "with statement", "context manager"),
            C("raising or logging errors", "رفع الأخطاء أو تسجيلها", "raise", "logging", "log the error", "re-raise", "custom exception"),
        ], "Wrap risky code in try, catch specific exceptions in except (not a bare except), use finally (or a with-block) for clean-up, and log or raise errors that you cannot handle."),
        Q("py-05", "junior", "Language features", "What is a list comprehension? Show or describe one.", [
            C("compact syntax for building lists", "صيغة مختصرة لبناء القوائم", "concise", "compact", "shorter", "one line", "one-line", "single line"),
            C("loop with optional condition", "حلقة مع شرط اختياري", "for x in", "for i in", "if ", "filter", "condition", "loop"),
            C("example such as [x*2 for x in ...]", "مثال", "[x", "[i", "for item in", "squares", "even numbers"),
            C("readability limits / generators", "حدود القراءة والمولدات", "readab", "generator", "too complex", "nested"),
        ], "A list comprehension builds a list in one expression, e.g. `[n * n for n in numbers if n % 2 == 0]`; keep it readable and switch to a loop or a generator expression when it gets complex."),
        Q("py-06", "junior", "Files and data", "How would you read a CSV file in Python and calculate the average of one column?", [
            C("open the file safely (with)", "فتح الملف بأمان", "with open", "open(", "context manager"),
            C("csv module or pandas", "وحدة csv أو pandas", "csv", "pandas", "read_csv", "dictreader", "csv.reader"),
            C("convert values to numbers", "تحويل القيم إلى أرقام", "float(", "int(", "convert", "to number", "astype", "numeric"),
            C("sum divided by count (or mean())", "المجموع مقسوماً على العدد", "sum", "len(", "mean(", "average", "divide"),
            C("handle missing or bad values", "معالجة القيم المفقودة", "missing", "empty", "none", "nan", "dropna", "skip", "invalid"),
        ], "Open with `with open(...)`, read rows using csv.DictReader (or pandas.read_csv), convert the column to float while skipping missing/invalid values, then sum / count (or df['col'].mean())."),
        Q("py-07", "junior", "Functions", "What are *args and **kwargs, and when would you use them?", [
            C("*args collects extra positional arguments", "*args للمعاملات الموضعية الإضافية", "*args", "args", "positional"),
            C("**kwargs collects keyword arguments", "**kwargs للمعاملات المسماة", "**kwargs", "kwargs", "keyword argument", "named argument"),
            C("flexible function signatures / wrappers", "دوال مرنة", "flexible", "any number", "variable number", "wrapper", "decorator", "pass through", "forward"),
            C("tuple / dictionary inside the function", "تُجمع في tuple وdict", "tuple", "dictionary", "dict"),
        ], "`*args` collects extra positional arguments into a tuple and `**kwargs` collects extra keyword arguments into a dict; use them for flexible signatures, wrappers and forwarding arguments."),
        Q("py-08", "junior", "Debugging", "A function returns the wrong result. How would you debug it?", [
            C("reproduce with a small input", "إعادة إنتاج الخطأ بمدخل صغير", "reproduce", "small input", "simple input", "minimal example", "isolate"),
            C("read the error / traceback", "قراءة رسالة الخطأ", "traceback", "error message", "stack trace", "read the error"),
            C("print / logging / debugger", "الطباعة أو السجلات أو المصحح", "print", "logging", "debugger", "pdb", "breakpoint", "ide debug", "step through"),
            C("write a test to confirm the fix", "كتابة اختبار للتأكد", "unit test", "write a test", "pytest", "test case", "assert"),
            C("check assumptions about inputs and values", "فحص الافتراضات", "assumption", "variable values", "inspect", "check the inputs", "expected output"),
        ], "Reproduce with a small input, read any traceback, inspect values with prints/logging or a debugger (breakpoint/pdb), narrow down where actual and expected diverge, fix it and add a test."),
        Q("py-09", "junior", "Tools", "What is Git, and how do you use it when working in a team?", [
            C("version control / history", "التحكم في الإصدارات", "version control", "history", "track changes", "versions"),
            C("commits with clear messages", "الالتزامات برسائل واضحة", "commit", "commit message"),
            C("branches and pull requests", "الفروع وطلبات الدمج", "branch", "pull request", "merge request", "pr "),
            C("merging and resolving conflicts", "الدمج وحل التعارضات", "merge", "conflict", "rebase"),
            C("code review", "مراجعة الشيفرة", "review", "reviewer"),
        ], "Git tracks changes. In a team you create a branch per task, commit small changes with clear messages, open a pull request for review, then merge and resolve conflicts."),
        Q("py-10", "junior", "Web", "How would you create a simple API endpoint that returns a user by ID using Flask or Django?", [
            C("define a route with an ID parameter", "تعريف مسار مع معرف", "route", "url", "path parameter", "<int:", "endpoint", "url pattern", "@app.route", "path("),
            C("query the database by ID", "الاستعلام عن قاعدة البيانات", "query", "database", "orm", "get(", "filter", "select"),
            C("return 404 when not found", "إرجاع 404 عند عدم الوجود", "404", "not found", "does not exist", "get_or_404"),
            C("return JSON with a status code", "إرجاع JSON مع رمز حالة", "json", "jsonify", "jsonresponse", "status code", "200", "serializ"),
            C("validate input / handle errors", "التحقق من المدخلات", "validate", "validation", "invalid", "error handling", "authentication", "permission"),
        ], "Define a GET route like /users/<int:id>, look the user up in the database, return 404 if missing, otherwise return JSON with status 200; validate the ID and protect private data."),
        Q("py-11", "junior", "Testing", "What is unit testing, and how would you test a function using pytest?", [
            C("testing small units in isolation", "اختبار وحدات صغيرة بمعزل", "unit", "small piece", "isolation", "single function"),
            C("pytest / unittest and assert", "pytest وassert", "pytest", "unittest", "assert"),
            C("cover normal and edge cases", "تغطية الحالات العادية والحدية", "edge case", "boundary", "empty", "invalid input", "normal case", "negative"),
            C("fixtures / mocks for dependencies", "fixtures وmocks", "fixture", "mock", "patch", "setup"),
            C("tests protect against regressions", "الاختبارات تمنع الانحدار", "regression", "refactor", "confidence", "break"),
        ], "A unit test checks one small unit in isolation. With pytest you write `test_*` functions using `assert`, cover normal, edge and invalid cases, use fixtures/mocks for dependencies, and rerun tests after every change."),
        Q("py-12", "junior", "Language features", "What is the difference between == and `is` in Python?", [
            C("== compares values (equality)", "== يقارن القيم", "equal", "equality", "same value", "compares value", "values"),
            C("`is` compares identity (same object)", "is تقارن الهوية", "identity", "same object", "memory", "id(", "same instance"),
            C("use `is` for None checks", "استخدام is مع None", "is none", "none", "singleton"),
            C("two equal lists are not the same object", "قائمتان متساويتان ليستا نفس الكائن", "two lists", "different objects", "list", "copy"),
        ], "`==` checks whether values are equal; `is` checks whether two names point to the same object. Use `is` for None (`if x is None`), and remember equal lists can still be different objects."),
        Q("py-13", "mid", "Language features", "Explain generators and the yield keyword. When are they better than returning a list?", [
            C("lazy evaluation, one item at a time", "تقييم كسول", "lazy", "one at a time", "on demand", "iterator"),
            C("memory efficiency for large data", "كفاءة الذاكرة", "memory", "large", "stream", "big file"),
            C("yield pauses and resumes the function", "yield يوقف الدالة ويستأنفها", "yield", "pause", "resume", "state"),
            C("single pass, cannot rewind", "تمرير واحد", "once", "exhaust", "single pass", "cannot be reused"),
        ], "A generator function uses yield to produce values lazily, keeping its state between calls; it saves memory on large or streamed data, but can be consumed only once."),
        Q("py-14", "mid", "Language features", "What are decorators in Python, and how would you write a simple one?", [
            C("function that wraps another function", "دالة تغلف دالة أخرى", "wraps", "wrapper", "takes a function", "higher-order", "function that"),
            C("@ syntax", "صيغة @", "@", "at sign", "syntactic sugar"),
            C("use cases: logging, timing, auth, caching", "حالات الاستخدام", "logging", "timing", "authentication", "caching", "permission", "retry"),
            C("functools.wraps keeps metadata", "functools.wraps للحفاظ على بيانات الدالة", "functools", "wraps(", "metadata", "docstring", "__name__"),
        ], "A decorator takes a function and returns a wrapped one, applied with @name. Typical uses: logging, timing, auth, caching; use functools.wraps to keep the original metadata."),
        Q("py-15", "mid", "Performance", "How would you find and fix a slow database query behind a Python endpoint (for example the N+1 problem)?", [
            C("measure first (profiling, query logs, EXPLAIN)", "القياس أولاً", "profil", "explain", "query log", "measure", "slow query log"),
            C("N+1 queries and eager loading / joins", "مشكلة N+1 والتحميل المسبق", "n+1", "n + 1", "select_related", "prefetch", "joinedload", "eager", "join"),
            C("indexes on filtered columns", "الفهارس", "index", "indices"),
            C("pagination / limit data", "التقسيم لصفحات", "pagination", "limit", "paginate"),
            C("caching", "التخزين المؤقت", "cache", "caching", "redis"),
        ], "Measure with profiling/query logs/EXPLAIN, remove N+1 patterns with joins or eager loading, add indexes for filtered columns, paginate large results and cache where safe."),
        Q("py-16", "senior", "Concurrency", "Explain the GIL and how you would choose between threads, processes and asyncio.", [
            C("GIL limits CPU-bound threading", "GIL تحد من الخيوط للمهام الحسابية", "gil", "global interpreter lock"),
            C("threads / asyncio for I/O-bound work", "الخيوط وasyncio لمهام الإدخال والإخراج", "i/o", "io-bound", "io bound", "asyncio", "threads", "network"),
            C("processes for CPU-bound work", "العمليات للمهام الحسابية", "multiprocessing", "processes", "cpu-bound", "cpu bound"),
            C("trade-offs: complexity, memory, shared state", "المفاضلات", "shared state", "overhead", "complexity", "race", "lock"),
        ], "The GIL lets one thread run Python bytecode at a time, so use threads/asyncio for I/O-bound work and multiprocessing for CPU-bound work, weighing overhead, shared state and complexity."),
    ],
    "frontend_developer": [
        Q("fe-01", "junior", "JavaScript", "What is the difference between let, const and var in JavaScript?", [
            C("block scope for let/const", "let/const لهما نطاق كتلة", "block scope", "block-scoped", "block scoped"),
            C("var is function scoped and hoisted", "var بنطاق دالة", "function scope", "function-scoped", "hoist"),
            C("const cannot be reassigned", "const لا تعاد تهيئته", "reassign", "cannot be changed", "constant"),
            C("prefer const by default", "تفضيل const", "prefer const", "by default", "const by default"),
        ], "let and const are block-scoped, var is function-scoped and hoisted. const prevents reassignment (not mutation of objects). Prefer const, use let when you must reassign, avoid var."),
        Q("fe-02", "junior", "React", "What are props and state in React, and how are they different?", [
            C("props are passed from parent to child", "props تمرر من الأب للابن", "parent", "passed", "from the parent", "pass data"),
            C("state is owned by the component and changes over time", "state يملكه المكون ويتغير", "state is", "internal", "changes over time", "usestate", "own state"),
            C("props are read-only", "props للقراءة فقط", "read-only", "read only", "immutable", "should not modify"),
            C("updating state triggers a re-render", "تحديث state يعيد الرسم", "re-render", "rerender", "render again", "setstate", "update the ui"),
        ], "Props are inputs passed from parent to child and are read-only; state is data a component owns and updates (useState), and changing it re-renders the UI."),
        Q("fe-03", "junior", "CSS", "How would you make a web page responsive?", [
            C("media queries", "استعلامات الوسائط", "media quer", "@media", "breakpoint"),
            C("flexbox or grid layouts", "تخطيطات flexbox أو grid", "flexbox", "flex", "grid"),
            C("relative units and fluid sizing", "وحدات نسبية", "rem", "em", "percentage", "%", "vw", "fluid", "max-width"),
            C("viewport meta tag / mobile-first", "وسم viewport والجوال أولاً", "viewport", "mobile-first", "mobile first"),
            C("test on real devices / devtools", "الاختبار على أجهزة", "devtools", "test on", "devices", "emulator"),
        ], "Use a viewport meta tag, mobile-first CSS with media queries, flexbox/grid, relative units (rem, %, vw), flexible images, and test on several screen sizes."),
        Q("fe-04", "junior", "Web basics", "What happens when you type a URL into a browser and press Enter?", [
            C("DNS lookup", "البحث في DNS", "dns"),
            C("HTTP/HTTPS request to the server", "طلب HTTP/HTTPS", "http", "https", "request", "tcp", "tls"),
            C("server responds with HTML/CSS/JS", "الخادم يرد بـ HTML", "response", "html", "server returns"),
            C("browser parses and renders the page", "المتصفح يحلل ويرسم الصفحة", "render", "parse", "dom", "css", "paint"),
        ], "DNS resolves the domain, the browser opens a connection (TLS for HTTPS) and sends an HTTP request, the server responds with HTML, and the browser parses it, loads CSS/JS and renders the page."),
        Q("fe-05", "junior", "Accessibility", "What is web accessibility and how do you make a page accessible?", [
            C("semantic HTML", "HTML دلالي", "semantic", "heading", "button", "label"),
            C("alt text for images", "نص بديل للصور", "alt text", "alt attribute", "alt="),
            C("keyboard navigation and focus", "التنقل بلوحة المفاتيح", "keyboard", "focus", "tab"),
            C("colour contrast and ARIA", "التباين وARIA", "contrast", "aria", "screen reader"),
        ], "Accessibility means people with disabilities can use the page: semantic HTML, alt text, keyboard navigation and visible focus, enough colour contrast, ARIA where needed, and testing with a screen reader."),
    ],
    "backend_developer": [
        Q("be-01", "junior", "APIs", "What is a REST API, and which HTTP methods and status codes do you use most?", [
            C("resources and URLs", "الموارد والمسارات", "resource", "endpoint", "url"),
            C("GET, POST, PUT/PATCH, DELETE", "طرق HTTP", "get", "post", "put", "patch", "delete"),
            C("status codes (200, 201, 400, 404, 500)", "رموز الحالة", "200", "201", "400", "401", "404", "500", "status code"),
            C("stateless and JSON", "بدون حالة وJSON", "stateless", "json"),
        ], "REST exposes resources through URLs and uses HTTP methods (GET read, POST create, PUT/PATCH update, DELETE remove) with meaningful status codes (200, 201, 400, 401, 404, 500); it is stateless and usually returns JSON."),
        Q("be-02", "junior", "Databases", "What is the difference between SQL and NoSQL databases, and how would you choose?", [
            C("SQL: tables, schema, relations", "SQL جداول وعلاقات", "table", "schema", "relational", "relation"),
            C("NoSQL: flexible documents / key-value", "NoSQL مرن", "document", "key-value", "flexible", "mongodb", "schema-less", "schemaless"),
            C("transactions and consistency (ACID)", "المعاملات والاتساق", "acid", "transaction", "consistency"),
            C("scale and data shape drive the choice", "الحجم وشكل البيانات", "scale", "scaling", "use case", "depends on"),
        ], "SQL databases use tables, schemas and relations with ACID transactions; NoSQL stores flexible documents or key-values and can scale horizontally. Choose by data shape, consistency needs and scale."),
        Q("be-03", "junior", "Security", "How do you protect an API against common attacks such as SQL injection?", [
            C("parameterised queries / ORM", "استعلامات معاملة أو ORM", "parameteri", "prepared statement", "orm", "bind"),
            C("validate and sanitise input", "التحقق من المدخلات", "validate", "sanitiz", "sanitis"),
            C("authentication and authorisation", "المصادقة والتفويض", "authentication", "authorization", "authorisation", "token", "jwt", "permission"),
            C("HTTPS and secrets management", "HTTPS وإدارة الأسرار", "https", "tls", "secret", "environment variable", "hash", "password"),
        ], "Use parameterised queries or an ORM, validate input, enforce authentication and authorisation, use HTTPS, hash passwords and keep secrets out of code."),
        Q("be-04", "junior", "Databases", "What is a database index, and what is the trade-off of adding one?", [
            C("speeds up lookups and filters", "يسرع البحث", "faster", "speed", "lookup", "search"),
            C("like a book index / B-tree", "مثل فهرس الكتاب", "book", "b-tree", "btree", "sorted"),
            C("slows writes and uses storage", "يبطئ الكتابة ويستهلك مساحة", "slower write", "writes", "insert", "storage", "disk", "overhead"),
            C("index columns used in WHERE / JOIN", "فهرسة أعمدة WHERE وJOIN", "where", "join", "frequently queried", "filter"),
        ], "An index lets the database find rows without scanning the whole table; it speeds reads on filtered/joined columns but slows writes and uses storage, so index selectively."),
        Q("be-05", "junior", "Fundamentals", "How would you handle a request that takes too long, such as sending 1,000 emails?", [
            C("move it to a background job / queue", "نقلها لمهمة خلفية", "background", "queue", "celery", "worker", "async", "job"),
            C("return immediately with a status", "إرجاع استجابة فورية", "immediately", "respond right away", "status", "202"),
            C("retries and failure handling", "إعادة المحاولة", "retry", "failure", "dead letter", "idempotent"),
            C("monitor progress / logging", "المراقبة", "monitor", "progress", "log"),
        ], "Do not block the request: enqueue a background job (Celery, a queue), return quickly with a status, retry failures safely, and log or expose progress."),
    ],
    "data_analyst": [
        Q("da-01", "junior", "SQL", "What is the difference between INNER JOIN and LEFT JOIN? Give an example.", [
            C("INNER JOIN returns only matching rows", "INNER JOIN الصفوف المتطابقة فقط", "inner join", "only matching", "only the matching", "both tables"),
            C("LEFT JOIN keeps all rows from the left table", "LEFT JOIN يحتفظ بكل صفوف اليسار", "left join", "all rows from the left", "all the rows from the left", "left table"),
            C("NULLs where there is no match", "NULL عند عدم التطابق", "null", "no match", "missing"),
            C("a concrete example (customers/orders)", "مثال", "customers", "orders", "for example", "e.g"),
        ], "INNER JOIN returns rows with matches in both tables; LEFT JOIN returns all left rows and fills NULLs where the right side has no match (e.g. customers with or without orders)."),
        Q("da-02", "junior", "Data quality", "How do you clean a messy dataset before analysing it?", [
            C("handle missing values", "معالجة القيم المفقودة", "missing", "null", "nan", "impute", "drop"),
            C("remove duplicates", "إزالة التكرارات", "duplicate"),
            C("fix types, formats and outliers", "تصحيح الأنواع والقيم الشاذة", "data type", "format", "outlier", "standardi", "inconsistent"),
            C("document steps and keep the raw data", "توثيق الخطوات", "document", "raw data", "reproducible", "keep a copy", "log"),
        ], "Inspect the data, handle missing values, remove duplicates, fix types/formats/outliers, validate against sources, and document each step while keeping the raw data."),
        Q("da-03", "junior", "Analysis", "How would you explain an unexpected drop in monthly sales?", [
            C("verify the data first", "التحقق من البيانات أولاً", "verify", "data quality", "check the data", "tracking", "pipeline"),
            C("segment by product, region, channel, customer", "التقسيم حسب المنتج والمنطقة", "segment", "break down", "by region", "by product", "channel", "cohort"),
            C("compare with previous periods / seasonality", "المقارنة بالفترات السابقة", "seasonal", "year over year", "previous", "compare", "trend"),
            C("external factors and a hypothesis", "عوامل خارجية وفرضيات", "hypothes", "campaign", "pricing", "competitor", "stock", "external"),
            C("present findings and next steps", "عرض النتائج", "present", "recommend", "next step", "stakeholder"),
        ], "Verify the data, segment the drop (product, region, channel, customer type), compare with prior periods and seasonality, test hypotheses (pricing, campaigns, stock), then present findings and recommended actions."),
        Q("da-04", "junior", "Visualisation", "How do you choose the right chart for your data?", [
            C("start from the question / audience", "ابدأ بالسؤال والجمهور", "question", "audience", "message", "story"),
            C("line charts for trends over time", "الخطي للاتجاهات", "line chart", "trend", "over time"),
            C("bar charts for comparisons", "الأعمدة للمقارنة", "bar chart", "compare", "comparison"),
            C("avoid clutter and misleading axes", "تجنب الازدحام", "clutter", "misleading", "pie", "axis", "simple"),
        ], "Start with the question and audience: line charts for trends, bar charts for comparisons, scatter plots for relationships; keep charts simple, labelled and not misleading."),
        Q("da-05", "junior", "Statistics", "What is the difference between mean and median, and when would you prefer the median?", [
            C("mean is the average, median the middle value", "المتوسط مقابل الوسيط", "average", "middle value", "middle", "sum divided"),
            C("outliers affect the mean", "القيم الشاذة تؤثر على المتوسط", "outlier", "extreme", "skew"),
            C("median for skewed data such as salaries", "الوسيط للبيانات المنحرفة", "salary", "salaries", "income", "skewed", "house price"),
            C("a numeric example", "مثال رقمي", "for example", "e.g", "1, 2", "numbers"),
        ], "The mean is the sum divided by the count; the median is the middle value. The mean is pulled by outliers, so prefer the median for skewed data such as salaries or prices."),
    ],
    "qa_engineer": [
        Q("qa-01", "junior", "Fundamentals", "What is the difference between a test case, a test plan and a bug report?", [
            C("test case: steps with expected result", "حالة الاختبار", "steps", "expected result", "test case"),
            C("test plan: scope, approach, resources", "خطة الاختبار", "scope", "approach", "strategy", "resources", "schedule", "test plan"),
            C("bug report: reproduce steps, actual vs expected, severity", "تقرير الخلل", "actual", "severity", "reproduce", "screenshot", "environment", "bug report"),
            C("clear and reproducible writing", "كتابة واضحة", "clear", "reproducible", "detail"),
        ], "A test case lists steps and the expected result; a test plan defines scope, approach, resources and schedule; a bug report gives reproduction steps, actual vs expected result, severity, environment and evidence."),
        Q("qa-02", "junior", "Fundamentals", "How would you test a login form?", [
            C("valid and invalid credentials", "بيانات صحيحة وخاطئة", "valid", "invalid", "wrong password", "incorrect"),
            C("empty fields and input validation", "حقول فارغة", "empty", "blank", "validation", "required"),
            C("security: lockout, SQL injection, HTTPS", "الأمان", "lockout", "injection", "https", "brute force", "security"),
            C("usability: error messages, show password, keyboard", "سهولة الاستخدام", "error message", "show password", "keyboard", "usability"),
            C("different browsers and devices", "متصفحات وأجهزة", "browser", "device", "mobile"),
        ], "Cover valid/invalid credentials, empty and malformed input, security (lockout, injection, HTTPS), usability (messages, password toggle, keyboard) and different browsers/devices."),
        Q("qa-03", "junior", "Process", "What is regression testing and why is it important?", [
            C("re-testing existing features after changes", "إعادة اختبار الميزات بعد التغيير", "existing", "after a change", "after changes", "re-test", "retest"),
            C("catches unintended breakage", "يكشف الأعطال غير المقصودة", "break", "unintended", "side effect"),
            C("automation suits regression", "الأتمتة مناسبة", "automat"),
            C("prioritise by risk / critical flows", "الأولوية حسب المخاطر", "risk", "critical", "priorit", "smoke"),
        ], "Regression testing re-checks existing functionality after changes to catch unintended breakage; automate it and prioritise critical flows by risk."),
        Q("qa-04", "junior", "Automation", "Which tests would you automate first, and which tools have you used or would you try?", [
            C("repetitive, stable, high-value tests", "اختبارات متكررة ومستقرة", "repetitive", "stable", "high value", "regression", "smoke"),
            C("tools: Selenium, Cypress, Playwright, pytest", "أدوات الأتمتة", "selenium", "cypress", "playwright", "pytest", "postman", "jest"),
            C("keep tests maintainable", "صيانة الاختبارات", "maintain", "page object", "flaky", "reliable"),
            C("manual testing for exploratory work", "الاختبار اليدوي الاستكشافي", "exploratory", "manual"),
        ], "Automate repetitive, stable, high-value checks (smoke/regression) with tools like Selenium, Cypress, Playwright or pytest; keep them maintainable and keep manual exploratory testing for new features."),
        Q("qa-05", "junior", "Process", "You find a serious bug the day before release. What do you do?", [
            C("reproduce and document it clearly", "إعادة إنتاجه وتوثيقه", "reproduce", "document", "report", "evidence"),
            C("assess severity and impact", "تقييم الخطورة والأثر", "severity", "impact", "priority", "risk"),
            C("communicate to the team / stakeholders", "إبلاغ الفريق", "communicate", "tell", "inform", "team lead", "product owner", "stakeholder"),
            C("support a go/no-go decision, retest the fix", "دعم قرار الإطلاق", "go/no-go", "delay", "hotfix", "retest", "workaround", "release decision"),
        ], "Reproduce and document it, assess severity and impact, tell the team and stakeholders immediately, support the go/no-go decision with facts, and retest any fix."),
    ],
    "digital_marketer": [
        Q("dm-01", "junior", "Fundamentals", "What is the difference between SEO and SEM?", [
            C("SEO: organic ranking", "SEO نتائج عضوية", "organic", "unpaid", "ranking"),
            C("SEM: paid search ads", "SEM إعلانات مدفوعة", "paid", "ads", "ppc", "google ads", "adwords"),
            C("SEO is long-term, SEM gives faster results", "SEO طويل المدى", "long-term", "long term", "faster", "immediate"),
            C("keywords and content quality", "الكلمات المفتاحية والمحتوى", "keyword", "content", "backlink"),
        ], "SEO earns organic rankings through content, keywords, technical health and backlinks (slower, lasting); SEM buys paid placement (e.g. Google Ads) for faster, controllable results."),
        Q("dm-02", "junior", "Analytics", "Which metrics would you track for a social media campaign, and why?", [
            C("reach and impressions", "الوصول والظهور", "reach", "impression"),
            C("engagement (likes, comments, shares)", "التفاعل", "engagement", "likes", "comments", "shares"),
            C("clicks, conversions and CTR", "النقرات والتحويلات", "click", "conversion", "ctr"),
            C("cost metrics (CPC, CPA, ROI)", "مقاييس التكلفة", "cpc", "cpa", "roi", "cost"),
            C("tie metrics to the campaign goal", "ربط المقاييس بالهدف", "goal", "objective", "kpi"),
        ], "Pick KPIs tied to the goal: reach/impressions for awareness, engagement for interest, clicks/CTR/conversions for action, and cost metrics (CPC, CPA, ROI) for efficiency."),
        Q("dm-03", "junior", "Planning", "How would you plan a content calendar for a new brand?", [
            C("define audience and goals", "تحديد الجمهور والأهداف", "audience", "goal", "persona"),
            C("content pillars and formats", "ركائز المحتوى", "pillar", "theme", "format", "video", "blog"),
            C("schedule and frequency per channel", "الجدولة", "schedule", "frequency", "calendar", "posting"),
            C("measure and adjust", "القياس والتعديل", "measure", "analytics", "adjust", "optimi"),
        ], "Define audience and goals, choose content pillars and formats per channel, schedule consistent posting, then measure results and adjust."),
        Q("dm-04", "junior", "Optimisation", "What is A/B testing, and how would you run one for an email subject line?", [
            C("compare two variants", "مقارنة نسختين", "two versions", "two variants", "variant a", "version a", "compare"),
            C("change one variable", "تغيير متغير واحد", "one variable", "single variable", "only one thing"),
            C("random split with enough sample size", "تقسيم عشوائي وعينة كافية", "random", "sample size", "split", "enough"),
            C("pick the winner with a clear metric", "اختيار الفائز بمقياس واضح", "open rate", "click rate", "winner", "statistical", "significan"),
        ], "Send two versions that differ in one variable to randomly split, large-enough groups, then pick the winner by a pre-defined metric (open or click rate) with statistical confidence."),
        Q("dm-05", "junior", "Strategy", "A campaign is getting clicks but few sales. What would you check?", [
            C("landing page relevance and speed", "صفحة الهبوط", "landing page", "page speed", "load"),
            C("audience / targeting match", "ملاءمة الاستهداف", "target", "audience"),
            C("offer, price and checkout friction", "العرض والسعر والدفع", "offer", "price", "checkout", "friction", "form"),
            C("tracking and funnel analysis", "التتبع وتحليل القمع", "tracking", "funnel", "analytics", "drop-off", "drop off"),
        ], "Review the funnel: targeting, ad-to-landing-page match, page speed and clarity, offer/price and checkout friction, and verify tracking before changing the campaign."),
    ],
    "accountant": [
        Q("ac-01", "junior", "Fundamentals", "What is the accounting equation, and why does it matter?", [
            C("assets = liabilities + equity", "الأصول = الخصوم + حقوق الملكية", "assets", "liabilities", "equity"),
            C("must always balance", "يجب أن يتوازن دائماً", "balance", "always", "equal"),
            C("basis of double-entry bookkeeping", "أساس القيد المزدوج", "double-entry", "double entry", "debit", "credit"),
            C("an example transaction", "مثال على معاملة", "for example", "e.g", "purchase", "loan"),
        ], "Assets = Liabilities + Equity must always balance; it underpins double-entry bookkeeping where every transaction affects at least two accounts."),
        Q("ac-02", "junior", "Fundamentals", "What is the difference between accounts payable and accounts receivable?", [
            C("payable: money the company owes suppliers", "الدائنة: ما تدين به الشركة", "owes", "owe", "suppliers", "vendors", "payable"),
            C("receivable: money customers owe the company", "المدينة: ما يدين به العملاء", "customers owe", "owed to", "receivable", "invoices sent"),
            C("liability vs asset on the balance sheet", "خصم مقابل أصل", "liability", "asset", "balance sheet"),
            C("cash-flow management and ageing", "إدارة التدفق النقدي", "cash flow", "ageing", "aging", "due date", "collection"),
        ], "Accounts payable is money the company owes suppliers (a liability); accounts receivable is money customers owe the company (an asset). Both are tracked by due date for cash-flow control."),
        Q("ac-03", "junior", "Reporting", "What does a bank reconciliation do, and how would you perform one?", [
            C("compare bank statement with ledger", "مقارنة كشف البنك بالدفاتر", "bank statement", "ledger", "cash book", "compare"),
            C("identify timing differences", "تحديد فروق التوقيت", "outstanding", "uncleared", "timing", "deposits in transit"),
            C("find errors, fees or fraud", "اكتشاف الأخطاء", "error", "fee", "fraud", "unauthorized", "unauthorised"),
            C("adjust entries and document", "تسويات وتوثيق", "adjust", "journal", "document", "sign off"),
        ], "Compare the bank statement with the cash ledger, explain differences (outstanding cheques, deposits in transit, fees, errors), post adjusting entries and document the result."),
        Q("ac-04", "junior", "Reporting", "What are the main financial statements and what does each show?", [
            C("balance sheet: financial position", "الميزانية: المركز المالي", "balance sheet", "financial position"),
            C("income statement: profit or loss", "قائمة الدخل", "income statement", "profit and loss", "p&l", "profit"),
            C("cash flow statement", "قائمة التدفقات النقدية", "cash flow"),
            C("equity statement / notes", "قائمة حقوق الملكية", "equity", "notes", "changes in equity"),
        ], "The balance sheet shows assets, liabilities and equity at a date; the income statement shows revenue, expenses and profit over a period; the cash flow statement shows cash movements; plus the statement of changes in equity and notes."),
        Q("ac-05", "junior", "Accuracy", "How do you make sure your accounting work is accurate and compliant?", [
            C("double-check and reconcile", "المراجعة والمطابقة", "double check", "double-check", "reconcile", "review"),
            C("follow standards (IFRS/local regulations)", "اتباع المعايير", "ifrs", "gaap", "standard", "regulation", "vat", "zakat", "compliance"),
            C("documentation and audit trail", "التوثيق ومسار التدقيق", "document", "audit trail", "supporting", "invoice", "receipt"),
            C("use software and controls", "البرامج والضوابط", "software", "excel", "erp", "control", "segregation"),
        ], "Reconcile and double-check, follow the applicable standards and regulations (IFRS, VAT), keep supporting documents and an audit trail, and use software and internal controls."),
    ],
    "customer_support": [
        Q("cs-01", "junior", "Communication", "A customer is angry about a delayed order. How do you handle the conversation?", [
            C("listen and stay calm", "الاستماع والهدوء", "listen", "calm", "patient"),
            C("apologise and show empathy", "الاعتذار والتعاطف", "apolog", "sorry", "empathy", "understand"),
            C("investigate and offer a clear solution", "التحقق وتقديم حل واضح", "solution", "investigate", "check the order", "refund", "replace", "resolve"),
            C("set expectations and follow up", "تحديد التوقعات والمتابعة", "follow up", "follow-up", "update", "timeline", "expect"),
        ], "Listen without interrupting, apologise and show empathy, check the facts, offer a clear solution with a timeline, and follow up until it is resolved."),
        Q("cs-02", "junior", "Process", "How do you prioritise when you have many open tickets?", [
            C("urgency and impact", "الأولوية حسب الإلحاح والأثر", "urgent", "urgency", "impact", "severity", "priority"),
            C("SLA / deadlines", "اتفاقية مستوى الخدمة", "sla", "deadline", "response time"),
            C("quick wins vs complex cases", "الحلول السريعة", "quick", "simple", "complex"),
            C("escalate when needed", "التصعيد", "escalat"),
        ], "Rank by urgency and customer impact, respect SLAs, clear quick wins, escalate complex or critical cases, and keep customers updated."),
        Q("cs-03", "junior", "Skills", "What makes a good support reply in writing?", [
            C("clear, concise, polite tone", "واضح ومختصر ومهذب", "clear", "concise", "polite", "friendly", "tone"),
            C("answer the actual question", "الإجابة عن السؤال الفعلي", "answer", "question", "solve", "problem"),
            C("steps and links, easy to follow", "خطوات يسهل اتباعها", "step", "link", "guide", "instruction"),
            C("proofread and personalise", "المراجعة والتخصيص", "proofread", "grammar", "personali", "name"),
        ], "A good reply is clear, concise and polite, answers the actual question, gives easy steps or links, and is proofread and personalised."),
        Q("cs-04", "junior", "Tools", "Which customer support tools have you used or would you learn, and how do they help?", [
            C("ticketing / CRM systems", "أنظمة التذاكر وCRM", "ticket", "crm", "zendesk", "freshdesk", "salesforce", "helpdesk", "help desk"),
            C("knowledge base / macros", "قاعدة المعرفة", "knowledge base", "macro", "faq", "template"),
            C("live chat / phone / email channels", "قنوات الاتصال", "live chat", "phone", "email", "whatsapp", "channel"),
            C("tracking metrics (CSAT, response time)", "قياس الأداء", "csat", "nps", "response time", "metric"),
        ], "Ticketing/CRM tools organise cases, a knowledge base and macros speed up answers, multiple channels reach customers where they are, and metrics such as CSAT and response time show performance."),
        Q("cs-05", "junior", "Judgement", "A customer asks for something against company policy. What do you do?", [
            C("explain the policy politely", "شرح السياسة بلطف", "explain", "policy", "politely"),
            C("offer alternatives within policy", "تقديم بدائل", "alternative", "option", "instead"),
            C("escalate to a supervisor when appropriate", "التصعيد للمشرف", "escalat", "supervisor", "manager"),
            C("stay honest, do not promise what you cannot give", "الصدق وعدم الوعد بما لا يمكن", "honest", "promise", "transparent"),
        ], "Explain the policy respectfully, offer the best alternatives within it, escalate if there may be an exception, and never promise something you cannot deliver."),
    ],
    "project_manager": [
        Q("pm-01", "junior", "Planning", "How do you plan a project from start to finish?", [
            C("define goals, scope and deliverables", "تحديد الأهداف والنطاق", "scope", "goal", "deliverable", "objective", "requirements"),
            C("break work into tasks and timeline", "تقسيم العمل وجدول زمني", "task", "timeline", "schedule", "milestone", "wbs", "gantt"),
            C("resources and budget", "الموارد والميزانية", "resource", "budget", "cost"),
            C("risks and communication plan", "المخاطر والتواصل", "risk", "communication", "stakeholder"),
            C("track progress and adjust", "المتابعة والتعديل", "track", "monitor", "adjust", "report"),
        ], "Define goals, scope and deliverables, break them into tasks with a timeline and milestones, plan resources and budget, identify risks and stakeholders, then track progress and adjust."),
        Q("pm-02", "junior", "Methods", "What is the difference between Agile and Waterfall?", [
            C("Waterfall: sequential phases", "الشلال: مراحل متتابعة", "sequential", "phases", "linear", "one after another"),
            C("Agile: iterative sprints and feedback", "المرن: دورات تكرارية", "iterative", "sprint", "incremental", "feedback"),
            C("handling change", "التعامل مع التغيير", "change", "flexib"),
            C("when to use each", "متى يُستخدم كل منهما", "when", "depends", "fixed requirements", "uncertain"),
        ], "Waterfall runs sequential phases with fixed scope; Agile delivers in short iterations (sprints) with continuous feedback and welcomes change. Choose by how stable the requirements are."),
        Q("pm-03", "junior", "Risk", "How do you handle a project that is running behind schedule?", [
            C("find the root cause", "إيجاد السبب الجذري", "root cause", "why", "cause", "analy"),
            C("re-prioritise scope / re-plan", "إعادة ترتيب الأولويات", "prioriti", "re-plan", "replan", "scope", "cut"),
            C("add resources or adjust the schedule carefully", "إضافة موارد أو تعديل الجدول", "resource", "overtime", "extend", "deadline"),
            C("communicate early with stakeholders", "التواصل المبكر", "communicate", "stakeholder", "inform", "transparent"),
        ], "Find the root cause, re-plan and re-prioritise scope, consider resources or schedule changes, and tell stakeholders early with a recovery plan."),
        Q("pm-04", "junior", "People", "How do you keep a team motivated and aligned?", [
            C("clear goals and roles", "أهداف وأدوار واضحة", "clear goal", "roles", "responsibilit", "expectation"),
            C("regular check-ins / stand-ups", "اجتماعات دورية", "stand-up", "standup", "check-in", "meeting", "1:1", "one-to-one"),
            C("recognise good work", "تقدير الإنجاز", "recogni", "appreciat", "celebrate", "feedback"),
            C("remove blockers / resolve conflicts", "إزالة العوائق", "blocker", "obstacle", "conflict", "support"),
        ], "Set clear goals and roles, hold regular check-ins, recognise good work, remove blockers and handle conflicts early."),
        Q("pm-05", "junior", "Tools", "Which project tools and documents do you use, and what do they achieve?", [
            C("task boards (Jira, Trello, Asana)", "لوحات المهام", "jira", "trello", "asana", "kanban", "board", "monday"),
            C("gantt / timeline planning", "التخطيط الزمني", "gantt", "timeline", "schedule"),
            C("risk register / status reports", "سجل المخاطر وتقارير الحالة", "risk register", "status report", "report"),
            C("documentation and shared knowledge", "التوثيق", "document", "confluence", "notion", "wiki"),
        ], "Task boards (Jira/Trello) show who does what, Gantt charts plan the timeline, risk registers and status reports keep stakeholders informed, and shared documentation keeps knowledge accessible."),
    ],
}

# Generic technical questions for roles that are not in the bank; {role} is replaced by the typed job title.
GENERIC_TECHNICAL = [
    {"id": "gen-01", "level": "junior", "topic": "Role knowledge", "text_en": "What are the most important skills and tools for a {role}, and how have you built them?",
     "concepts": [], "hint": "Name the 3-4 core skills or tools of the role, say how you learned each (study, projects, work) and give one concrete example."},
    {"id": "gen-02", "level": "junior", "topic": "Role knowledge", "text_en": "Describe a typical task a {role} does and how you would approach it step by step.",
     "concepts": [], "hint": "Pick one realistic task, explain your steps in order (understand, plan, do, check), and mention quality checks."},
    {"id": "gen-03", "level": "junior", "topic": "Problem solving", "text_en": "A task for a {role} is unclear and the deadline is close. What do you do?",
     "concepts": [], "hint": "Clarify requirements with the right person, break the task down, prioritise, communicate risks early and deliver in steps."},
    {"id": "gen-04", "level": "junior", "topic": "Quality", "text_en": "How do you check the quality of your work as a {role} before you hand it over?",
     "concepts": [], "hint": "Describe self-review, checklists, tests or peer review, and how you fix issues you find."},
    {"id": "gen-05", "level": "junior", "topic": "Learning", "text_en": "How do you keep your skills up to date as a {role}?",
     "concepts": [], "hint": "Mention courses, practice projects, documentation, communities or mentors, and a recent example of something you learned."},
]


def hr(id: str, en: str, ar: str, themes: List[Concept], hint_en: str, star: bool = True) -> dict:
    return {"id": id, "type": "hr", "level": "all", "topic": "Behavioural", "text_en": en, "text_ar": ar, "concepts": themes,
            "hint": hint_en, "star": star}


HR_QUESTIONS: List[dict] = [
    hr("hr-01", "Tell me about yourself.", "حدثني عن نفسك.", [
        C("your background / education", "خلفيتك وتعليمك", "studied", "graduat", "degree", "university", "background", "درست", "تخرجت", "جامعة"),
        C("relevant skills or experience", "المهارات والخبرة", "skill", "experience", "project", "worked", "internship", "مهارات", "خبرة", "مشروع"),
        C("what you want next / why this field", "ما تريده لاحقاً", "looking for", "want to", "goal", "passion", "interested", "أبحث", "أطمح", "هدفي", "شغوف"),
    ], "Use a short present-past-future structure: who you are now, the experience and skills that matter for the role, and what you want next.", star=False),
    hr("hr-02", "Why do you want this role, and why should we hire you?", "لماذا تريد هذه الوظيفة ولماذا نوظفك؟", [
        C("interest in the role/company", "الاهتمام بالوظيفة والشركة", "interested", "excited", "passion", "role", "company", "motivat", "مهتم", "شغوف", "الشركة"),
        C("matching skills and strengths", "المهارات المطابقة", "skill", "strength", "experience", "good at", "مهارات", "خبرة"),
        C("value you would add", "القيمة التي ستضيفها", "contribute", "add value", "help the team", "bring", "benefit", "أضيف", "أساهم", "أفيد"),
    ], "Link your strongest relevant skills to the role's needs, show real interest in the company, and say what value you would add.", star=False),
    hr("hr-03", "What are your greatest strengths? Give an example.", "ما هي أبرز نقاط قوتك؟ أعط مثالاً.", [
        C("a clear, relevant strength", "نقطة قوة واضحة", "strength", "good at", "strong", "ability", "قوتي", "أتميز"),
        C("evidence from a real example", "دليل من مثال حقيقي", "for example", "when i", "once", "project", "مثلا", "على سبيل المثال", "مشروع"),
        C("result or impact", "النتيجة والأثر", "result", "improved", "achieved", "helped", "success", "نتيجة", "حققت", "نجح"),
    ], "Choose a strength relevant to the job, prove it with a short real example, and finish with its result.", star=False),
    hr("hr-04", "What is a weakness you are working on?", "ما هي نقطة ضعف تعمل على تحسينها؟", [
        C("an honest, real weakness", "نقطة ضعف صادقة", "weakness", "struggle", "used to", "sometimes", "difficult", "ضعف", "أجد صعوبة"),
        C("steps you are taking to improve", "خطوات التحسين", "improv", "working on", "learning", "course", "practice", "feedback", "أعمل على", "أتعلم", "دورة"),
        C("progress or result so far", "التقدم المحقق", "progress", "better", "now", "since then", "تحسنت", "الآن"),
    ], "Name a real, non-critical weakness, explain what you are doing about it and show the progress you have made.", star=False),
    hr("hr-05", "Tell me about a time you faced a difficult challenge at work, study or in a project. What did you do?", "حدثني عن تحدٍ صعب واجهته في العمل أو الدراسة أو مشروع. ماذا فعلت؟", [
        C("the situation and the challenge", "الموقف والتحدي", "challenge", "problem", "difficult", "situation", "تحدي", "مشكلة", "موقف"),
        C("the actions you personally took", "الإجراءات التي اتخذتها", "i decided", "i started", "i created", "i built", "i organi", "so i", "i asked", "قررت", "بدأت", "قمت", "نفذت"),
        C("the outcome and what you learned", "النتيجة وما تعلمته", "result", "outcome", "learned", "as a result", "improved", "تعلمت", "نتيجة", "النتيجة"),
    ], "Use STAR: Situation, Task, the Actions you took, and the Result (with numbers if possible) plus what you learned."),
    hr("hr-06", "Describe a time you worked in a team. What was your role and how did you handle disagreements?", "حدثني عن عمل ضمن فريق. ما دورك وكيف تعاملت مع الخلافات؟", [
        C("your specific role", "دورك المحدد", "my role", "i was responsible", "i handled", "i worked on", "دوري", "كنت مسؤولا", "كنت مسؤولاً"),
        C("communication and listening", "التواصل والاستماع", "listen", "communicat", "discuss", "talked", "agree", "تواصل", "ناقشت", "استمعت"),
        C("a team result", "نتيجة الفريق", "result", "delivered", "completed", "success", "achieved", "أنجزنا", "نجح", "نتيجة"),
    ], "Describe the team goal, your own role, how you handled a disagreement respectfully, and what the team achieved."),
    hr("hr-07", "How do you handle pressure and tight deadlines?", "كيف تتعامل مع الضغط والمواعيد النهائية الضيقة؟", [
        C("prioritising and planning", "ترتيب الأولويات والتخطيط", "priorit", "plan", "organi", "list", "schedule", "أولويات", "خطة", "أنظم"),
        C("staying calm / asking for help", "الهدوء وطلب المساعدة", "calm", "ask for help", "communicat", "support", "هادئ", "أطلب المساعدة"),
        C("a real example with a result", "مثال حقيقي بنتيجة", "for example", "once", "last", "delivered", "on time", "مثلا", "في مرة", "سلمت"),
    ], "Explain your method (prioritise, plan, communicate) and back it with a real example where you met a deadline."),
    hr("hr-08", "Tell me about a mistake you made and what you learned from it.", "حدثني عن خطأ ارتكبته وماذا تعلمت منه.", [
        C("owning the mistake", "تحمل المسؤولية", "i made", "my mistake", "i forgot", "i missed", "i should", "my fault", "أخطأت", "خطئي", "نسيت"),
        C("fixing it / limiting the damage", "الإصلاح", "fixed", "corrected", "solved", "apologi", "told", "أصلحت", "صححت", "أبلغت"),
        C("the lesson and a changed habit", "الدرس والعادة الجديدة", "learned", "lesson", "now i", "since then", "checklist", "تعلمت", "الآن أنا", "منذ ذلك"),
    ], "Own the mistake without blaming others, explain how you fixed it, and describe what you now do differently."),
    hr("hr-09", "Where do you see yourself in five years?", "أين ترى نفسك بعد خمس سنوات؟", [
        C("realistic growth in the field", "نمو واقعي في المجال", "grow", "senior", "lead", "expert", "develop", "advance", "أتطور", "أصبح", "خبير"),
        C("skills you plan to build", "المهارات التي تنوي بناءها", "learn", "skill", "certif", "course", "أتعلم", "مهارات", "شهادة"),
        C("connection to the company/role", "الارتباط بالشركة والوظيفة", "company", "team", "role", "contribute", "الشركة", "الفريق", "أساهم"),
    ], "Show realistic growth in the same field, name skills you will build, and connect your plan to how you can contribute here.", star=False),
    hr("hr-10", "How do you learn a new skill or tool quickly? Give an example.", "كيف تتعلم مهارة أو أداة جديدة بسرعة؟ أعط مثالاً.", [
        C("a learning method (docs, courses, practice)", "طريقة التعلم", "documentation", "course", "tutorial", "practice", "video", "project", "دورة", "تطبيق", "ممارسة"),
        C("applying it in a real task", "تطبيقها في مهمة", "built", "applied", "used it", "project", "طبقت", "استخدمت", "مشروع"),
        C("a concrete example and result", "مثال ونتيجة", "for example", "once", "result", "within", "weeks", "days", "مثلا", "خلال", "أسابيع"),
    ], "Describe your method, then give a real example of a tool or skill you learned and used within a short time."),
    hr("hr-11", "Tell me about a time you received critical feedback. How did you react?", "حدثني عن مرة تلقيت فيها ملاحظات نقدية. كيف تصرفت؟", [
        C("listening openly", "الاستماع بانفتاح", "listen", "accept", "understood", "thank", "open", "استمعت", "تقبلت", "شكرت"),
        C("acting on the feedback", "العمل بالملاحظات", "changed", "improved", "applied", "worked on", "adjust", "حسنت", "عدلت", "طبقت"),
        C("the result", "النتيجة", "result", "better", "since then", "next time", "نتيجة", "أفضل"),
    ], "Show you listen without defensiveness, act on the feedback, and can point to the improvement that followed."),
    hr("hr-12", "Do you have any questions for us?", "هل لديك أسئلة لنا؟", [
        C("questions about the role or team", "أسئلة عن الوظيفة والفريق", "role", "team", "day-to-day", "expect", "responsibilit", "الفريق", "المهام", "الدور"),
        C("questions about growth or training", "أسئلة عن التطور والتدريب", "growth", "training", "learn", "develop", "mentor", "تدريب", "تطور"),
        C("questions about success measures / next steps", "أسئلة عن النجاح والخطوات التالية", "success", "measure", "next step", "kpi", "evaluat", "نجاح", "التقييم", "الخطوة"),
    ], "Prepare 2-3 thoughtful questions about the role, the team, growth and how success is measured. Avoid asking only about salary.", star=False),
]


def all_questions() -> Dict[str, dict]:
    out: Dict[str, dict] = {}
    for role, items in TECHNICAL.items():
        for q in items:
            out[q["id"]] = {**q, "role": role}
    for q in HR_QUESTIONS:
        out[q["id"]] = {**q, "role": None}
    for q in GENERIC_TECHNICAL:
        out[q["id"]] = {**q, "type": "technical", "text_ar": None, "role": "general"}
    return out


QUESTIONS: Dict[str, dict] = all_questions()


def role_label(role_key: str, lang: str = "en", custom_title: str = "") -> str:
    if role_key in ROLES:
        return ROLES[role_key]["label"][1 if lang == "ar" else 0]
    return custom_title or ("الوظيفة" if lang == "ar" else "this role")


def detect_role(title: str) -> Optional[str]:
    """Map a free-text job title to a role in the bank (None = not in the bank)."""
    from services.ai.job_search import normalize
    t = f" {normalize(title)} "
    for key, words in ROLE_KEYWORDS:
        if any(f" {normalize(w)} " in t or (len(w) > 4 and normalize(w) in t) for w in words):
            return key
    return None


def detect_level(title: str) -> str:
    from services.ai.job_search import normalize
    t = f" {normalize(title)} "
    if any(f" {w} " in t for w in ("senior", "lead", "principal", "staff", "خبير", "كبير", "متقدم")):
        return "senior"
    if any(f" {w} " in t for w in ("junior", "entry", "graduate", "intern", "trainee", "fresher", "associate", "مبتدي", "متدرب", "حديث التخرج")):
        return "junior"
    if any(f" {w} " in t for w in ("mid", "intermediate", "متوسط")):
        return "mid"
    return "junior"
