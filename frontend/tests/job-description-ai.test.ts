/**
 * Unit tests for the AI Job Description Generator helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  JD_FEATURE,
  MAX_DRAFT_CHARS,
  IMPROVE_PRESETS,
  buildGenerateMessage,
  buildImproveMessage,
  salaryText,
  skillsList,
  tidyGeneratedText,
  validateJdInputs,
} from "../src/features/company/services/job-description-ai.logic.ts"

const REACT_JOB = {
  title: "React Developer",
  location: "Riyadh",
  experience: "2 years",
  skills: "React, JavaScript, HTML, CSS",
  employmentType: "Full-time",
}

test("feature name matches the backend registration", () => {
  assert.equal(JD_FEATURE, "job_description_generator")
})

test("the React Developer example is valid and carries every detail to the AI", () => {
  const v = validateJdInputs(REACT_JOB)
  assert.deepEqual(v, { ok: true, errors: [], missing: [] })
  const msg = buildGenerateMessage(REACT_JOB, "en")
  assert.match(msg, /^TASK: generate/)
  assert.match(msg, /OUTPUT LANGUAGE: English/)
  for (const s of ["Job title: React Developer", "Location: Riyadh", "Experience required: 2 years",
    "Required skills: React, JavaScript, HTML, CSS", "Employment type: Full-time", "Salary: not specified"]) {
    assert.ok(msg.includes(s), s)
  }
  assert.doesNotMatch(msg, /VARIATION/)
})

test("missing title blocks generation; other gaps only warn", () => {
  assert.deepEqual(validateJdInputs({ title: "  " }).errors, ["title_missing"])
  const v = validateJdInputs({ title: "Designer" })
  assert.equal(v.ok, true)
  assert.deepEqual(v.missing, ["location", "experience", "skills", "employmentType"])
  assert.deepEqual(validateJdInputs({ title: "x".repeat(81) }).errors, ["title_too_long"])
  assert.deepEqual(validateJdInputs({ title: "Dev", salaryMin: 9000, salaryMax: 5000 }).errors, ["salary_range_invalid"])
})

test("unspecified details are marked so the AI does not invent them", () => {
  const msg = buildGenerateMessage({ title: "Designer" }, "ar")
  assert.match(msg, /OUTPUT LANGUAGE: Arabic/)
  assert.match(msg, /Location: not specified/)
  assert.match(msg, /Salary: not specified/)
})

test("salary text covers ranges, one-sided values and swapped inputs", () => {
  assert.equal(salaryText(8000, 12000), "8000 - 12000 SAR per month")
  assert.equal(salaryText(12000, 8000), "8000 - 12000 SAR per month")
  assert.equal(salaryText(8000, null), "from 8000 SAR per month")
  assert.equal(salaryText(undefined, 9000), "up to 9000 SAR per month")
  assert.equal(salaryText(0, 0), "not specified")
})

test("skills are split on commas (incl. Arabic comma), trimmed and de-duplicated", () => {
  assert.deepEqual(skillsList("React, javascript ,HTML، CSS, react"), ["React", "javascript", "HTML", "CSS"])
  assert.deepEqual(skillsList(["Go", " ", "Go"]), ["Go"])
})

test("regenerate asks for different wording with the same facts", () => {
  const msg = buildGenerateMessage(REACT_JOB, "en", 3)
  assert.match(msg, /VARIATION: this is draft number 3/)
  assert.ok(msg.includes("Job title: React Developer"))
})

test("improve sends the employer's edited text, the instruction and the facts", () => {
  const edited = "React Developer\nWe build great apps.\n- Build UI"
  const msg = buildImproveMessage(REACT_JOB, edited, IMPROVE_PRESETS[1].instruction, "en")
  assert.match(msg, /^TASK: improve/)
  assert.ok(msg.includes(IMPROVE_PRESETS[1].instruction))
  assert.ok(msg.includes("<<<\n" + edited + "\n>>>"))
  assert.ok(msg.includes("Job title: React Developer"))
  const long = buildImproveMessage(REACT_JOB, "x".repeat(20000), "shorter", "en")
  assert.ok(long.length < 8000, "stays under the backend message limit")
  assert.ok(long.includes("x".repeat(MAX_DRAFT_CHARS)))
})

test("control characters and huge notes are cleaned before sending", () => {
  const msg = buildGenerateMessage({ ...REACT_JOB, notes: "a\u0000b" + "n".repeat(2000) }, "en")
  assert.doesNotMatch(msg, /\u0000/)
  assert.ok(msg.length < 2500)
})

test("output tidy-up removes chatty preambles and extra blank lines only", () => {
  assert.equal(tidyGeneratedText("Here is the job description:\n\nReact Developer\n\n\n\nAbout:"), "React Developer\n\nAbout:")
  assert.equal(tidyGeneratedText("React Developer\r\n- Build UI"), "React Developer\n- Build UI")
  assert.equal(tidyGeneratedText("  "), "")
  assert.equal(
    tidyGeneratedText("Employment details:  \nFull-time  \nSalary: not specified\n- Benefits: غير محدد"),
    "Employment details:\nFull-time"
  )
  // Ordinary sentences that merely contain the words are kept.
  assert.equal(tidyGeneratedText("Hours are not specified here but flexible."), "Hours are not specified here but flexible.")
})

// ---------------------------------------------------------------- Improve with AI (compare flow)
import {
  IMPROVER_FEATURE,
  ANALYSIS_MARK,
  IMPROVED_MARK,
  buildReviewMessage,
  detectTextLang,
  parseReview,
  removeFlaggedLines,
  requiredTerms,
  checkPreservation,
} from "../src/features/company/services/job-description-ai.logic.ts"

const ORIGINAL = "We need a Python developer who knows Django and databases."
const GOOD_OUTPUT = `${ANALYSIS_MARK}
UNCLEAR RESPONSIBILITIES:
- The text does not say what the developer will build.
MISSING REQUIREMENTS:
- Experience level is not stated.
- Employment type is not stated.
FORMATTING PROBLEMS:
- None found
${IMPROVED_MARK}
Python Developer

Role summary:
We are looking for a Python developer to build and maintain web applications.

Key responsibilities:
- Build and maintain web applications using Django
- Design and work with databases

Required skills:
- Python
- Django
- Databases`

test("improver feature name matches the backend registration", () => {
  assert.equal(IMPROVER_FEATURE, "job_post_improver")
})

test("review request carries only employer-asserted facts, the original text and the description language", () => {
  const msg = buildReviewMessage(
    { title: "Python Developer", location: "Riyadh", experience: "2-4 years", employmentType: "Full-time", workplace: "Hybrid", education: "Bachelor's", skills: "Python, Django" },
    ORIGINAL,
    "ar"
  )
  assert.match(msg, /KNOWN JOB FACTS/)
  assert.ok(msg.includes("Job title: Python Developer"))
  assert.ok(msg.includes("Required skills: Python, Django"))
  assert.ok(msg.includes("OUTPUT LANGUAGE (for the analysis bullets): Arabic"))
  assert.ok(msg.includes("DESCRIPTION LANGUAGE (for the improved description): English"))
  // form DEFAULTS must not reach the model as if the employer had said them
  for (const leaked of ["Riyadh", "2-4 years", "Full-time", "Hybrid", "Bachelor"]) assert.ok(!msg.includes(leaked), leaked)
  assert.ok(msg.includes("<<<" + String.fromCharCode(10) + ORIGINAL + String.fromCharCode(10) + ">>>"))
  assert.ok(buildReviewMessage({ title: "x" }, "y".repeat(20000), "en").length < 8000)
})

test("description language follows the script of the employer's text", () => {
  assert.equal(detectTextLang("We need a Python developer"), "en")
  assert.equal(detectTextLang("مطلوب مطور بايثون يعرف جانغو"), "ar")
  assert.equal(detectTextLang("123", "ar"), "ar")
})

test("parseReview splits the analysis bullets from the improved text", () => {
  const r = parseReview(GOOD_OUTPUT)
  assert.equal(r.structured, true)
  assert.deepEqual(r.unclear, ["The text does not say what the developer will build."])
  assert.deepEqual(r.missing, ["Experience level is not stated.", "Employment type is not stated."])
  assert.deepEqual(r.formatting, [])
  assert.match(r.improved, /^Python Developer/)
  assert.ok(!r.improved.includes("==="))
})

test("parseReview survives a model that ignores the format", () => {
  const r = parseReview("Python Developer\n\nKey responsibilities:\n- Build apps")
  assert.equal(r.structured, false)
  assert.match(r.improved, /Key responsibilities/)
  assert.deepEqual([r.unclear, r.missing, r.formatting], [[], [], []])
  assert.equal(parseReview("").improved, "")
  assert.equal(parseReview(`${ANALYSIS_MARK}\nMISSING REQUIREMENTS:\n- x`).structured, false)
})

test("required terms come from the employer's wording", () => {
  const terms = requiredTerms(ORIGINAL)
  assert.ok(terms.includes("Python") && terms.includes("Django"))
  assert.ok(!terms.includes("We") && !terms.includes("need"))
  assert.ok(requiredTerms("Need 3 years of Node.js and C#").includes("3"))
  assert.ok(requiredTerms("Need 3 years of Node.js and C#").includes("Node.js"))
})

test("the good suggestion passes the preservation check", () => {
  const improved = parseReview(GOOD_OUTPUT).improved
  const c = checkPreservation(ORIGINAL, improved, { title: "Python Developer" })
  assert.deepEqual(c, { dropped: [], addedRisk: [], ok: true })
})

test("invented salary, benefits and numbers are flagged", () => {
  const bad = "Python Developer\n- Django\n- Databases\n\nWe offer a competitive salary of 15000 SAR, health insurance and a yearly bonus."
  const c = checkPreservation(ORIGINAL, bad, { title: "Python Developer" })
  assert.equal(c.ok, false)
  for (const w of ["salary", "insurance", "bonus", "15000"]) assert.ok(c.addedRisk.includes(w), w)
})

test("salary words are fine when the employer provided a salary", () => {
  const c = checkPreservation(
    "Python developer with Django. Salary 9000-12000.",
    "Python Developer\n- Django\nSalary: 9000 - 12000 SAR per month",
    { title: "Python Developer", salaryMin: 9000, salaryMax: 12000 }
  )
  assert.deepEqual(c.addedRisk, [])
})

test("dropping an original requirement is flagged", () => {
  const kept = checkPreservation(ORIGINAL, "Python Developer\n- Build web applications using Django", { title: "Python Developer" })
  assert.deepEqual(kept, { dropped: [], addedRisk: [], ok: true })
  const c = checkPreservation(ORIGINAL, "Backend Engineer\n- Build web applications", { title: "Backend Engineer" })
  assert.equal(c.ok, false)
  assert.deepEqual(c.addedRisk, [])
  assert.ok(c.dropped.includes("Python") && c.dropped.includes("Django"))
  // A requirement number the employer wrote must survive too.
  const years = checkPreservation("Need 3 years of Django.", "Django developer wanted.", { title: "x" })
  assert.ok(years.dropped.includes("3"))
})

test("skills entered in the form must also survive the rewrite", () => {
  const c = checkPreservation(ORIGINAL, "Python Developer\n- Django and databases", { title: "x", skills: "Python, Django, PostgreSQL" })
  assert.deepEqual(c.dropped, ["PostgreSQL"])
})

test("invented named technologies are flagged but whole words only", () => {
  const c = checkPreservation(ORIGINAL, "Python Developer\n- Django\n- Databases such as PostgreSQL or MySQL, version control with Git", { title: "Python Developer" })
  for (const w of ["postgresql", "mysql", "git"]) assert.ok(c.addedRisk.includes(w), w)
  const ok = checkPreservation(ORIGINAL, "Python Developer\n- Django\n- Databases\n- Digital products", { title: "Python Developer" })
  assert.deepEqual(ok.addedRisk, []) // "digital" must not match "git"
  // A technology the employer wrote may be repeated.
  const same = checkPreservation("Need Python, Django and PostgreSQL.", "Python Developer\n- Django\n- PostgreSQL", { title: "x" })
  assert.deepEqual(same.addedRisk, [])
})

test("the Arabic transliteration of Python/Django is reported as dropped (facts must keep their spelling)", () => {
  const c = checkPreservation(ORIGINAL, "مطور برمجيات بايثون ودايجو وقواعد بيانات", { title: "x" })
  assert.ok(c.dropped.includes("Python") && c.dropped.includes("Django"))
})

test("requirements the employer never stated (full-time, degree, English...) are flagged", () => {
  const sug = "Python Developer\n- Build apps with Django\n- Relevant academic background\n- Must be available for full-time employment\n- Must be able to work in English"
  const c = checkPreservation(ORIGINAL, sug, { title: "Python Developer" })
  for (const w of ["academic", "full-time", "english"]) assert.ok(c.addedRisk.includes(w), w)
  // ...but not when the employer wrote them
  const ok = checkPreservation("Need a Python developer, full-time, English speaking.", "Python Developer\n- Full-time\n- English", { title: "x" })
  assert.deepEqual(ok.addedRisk, [])
})

test("removeFlaggedLines deletes only the flagged lines", () => {
  const text = "Python Developer\n\nRequirements:\n- Python and Django\n- Relevant academic background\n- Must be available for full-time employment\n- Databases"
  const cleaned = removeFlaggedLines(text, ["academic", "full-time"])
  assert.equal(cleaned, "Python Developer\n\nRequirements:\n- Python and Django\n- Databases")
  assert.equal(removeFlaggedLines("Pay 15000 SAR\nBuild apps", ["15000"]), "Build apps")
  assert.equal(removeFlaggedLines("Build apps", []), "Build apps")
})
