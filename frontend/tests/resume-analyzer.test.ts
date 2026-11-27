/**
 * Unit tests for the Resume Analyzer helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  MAX_RESUME_BYTES,
  checkFile,
  errorNotice,
  formatSize,
  parseAnalysis,
  scoreBand,
  sectionLabel,
  suggestionsText,
} from "../src/features/candidate/services/resume-analyzer.logic.ts"

const analysis = (over: Record<string, unknown> = {}) => ({
  score: 82,
  label: "Good",
  categories: [
    {
      key: "skills",
      label: "Skills",
      score: 90,
      weight: 20,
      points: 18,
      checks: [{ id: "count", label: "Number of recognised skills", max: 30, earned: 30, status: "pass", evidence: "10 recognised skills" }],
    },
  ],
  strengths: [{ category: "skills", title: "Skills", detail: "d" }],
  improvements: [{ category: "clarity", severity: "high", title: "Quantified results", detail: "0 points", suggestion: "Add numbers", example: "Cut load time by 35%" }],
  missing: [{ category: "structure", title: "Email address", detail: "none" }],
  extracted: { language: "en", pages: 1, words: 300, sections: ["skills"], skills: ["Python"], estimatedYears: 3, datedRoles: 2, education: "Bachelor's", hasEmail: true, hasPhone: false, truncated: false },
  target: null,
  method: "m",
  notice: "Not stored.",
  ...over,
})

test("file checks mirror the server rules", () => {
  assert.equal(checkFile(null), "file_missing")
  assert.equal(checkFile({ name: "", size: 10 }), "file_missing")
  assert.equal(checkFile({ name: "cv.pdf", size: 0 }), "file_empty")
  assert.equal(checkFile({ name: "cv.pdf", size: MAX_RESUME_BYTES + 1 }), "file_too_large")
  for (const bad of ["cv.txt", "cv.exe", "cv.doc", "cv", "cv.pdf.exe", "cv.docx.html"]) assert.equal(checkFile({ name: bad, size: 100 }), "unsupported_type", bad)
  for (const ok of ["cv.pdf", "CV.PDF", "my resume.docx", "a.b.Docx"]) assert.equal(checkFile({ name: ok, size: 100 }), null, ok)
  assert.equal(checkFile({ name: "cv.pdf", size: MAX_RESUME_BYTES }), null)
})

test("size formatting", () => {
  assert.deepEqual([500, 2048, 5 * 1024 * 1024].map(formatSize), ["500 B", "2 KB", "5.0 MB"])
})

test("parses a valid analysis", () => {
  const a = parseAnalysis(analysis())
  assert.ok(a)
  assert.equal(a.score, 82)
  assert.equal(a.categories[0].checks[0].status, "pass")
  assert.equal(a.improvements[0].severity, "high")
  assert.equal(a.extracted.estimatedYears, 3)
  assert.equal(a.target, null)
})

test("rejects malformed payloads", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, analysis({ score: "high" }), analysis({ categories: [] }), analysis({ extracted: null })]) {
    assert.equal(parseAnalysis(bad), null)
  }
})

test("numbers are clamped and unknown values are sanitised", () => {
  const a = parseAnalysis(
    analysis({
      score: 140,
      categories: [{ key: "x", label: "X", score: -5, weight: 500, points: 3, checks: [{ id: "c", label: "c", max: 10, earned: 99, status: "pass", evidence: "" }, { id: "d", max: 1, earned: 1, status: "weird" }, null] }],
      improvements: [{ title: "t", suggestion: "s", severity: "critical!" }, { title: "", suggestion: "s" }],
    })
  )
  assert.ok(a)
  assert.equal(a.score, 100)
  assert.deepEqual([a.categories[0].score, a.categories[0].weight], [0, 100])
  assert.equal(a.categories[0].checks.length, 1)
  assert.equal(a.categories[0].checks[0].earned, 10)
  assert.equal(a.improvements.length, 1)
  assert.equal(a.improvements[0].severity, "low")
})

test("only whitelisted fields survive (no e-mail, phone or raw text can reach the screen)", () => {
  const a = parseAnalysis(
    analysis({
      extracted: { language: "en", pages: 1, words: 3, sections: [], skills: ["Python"], estimatedYears: null, datedRoles: 0, education: "", hasEmail: true, hasPhone: true, truncated: false, email: "a@b.test", rawText: "SECRET RESUME" },
      text: "SECRET RESUME",
    })
  )
  assert.ok(a)
  assert.ok(!JSON.stringify(a).includes("a@b.test"))
  assert.ok(!JSON.stringify(a).includes("SECRET"))
})

test("target block is parsed", () => {
  const a = parseAnalysis(analysis({ target: { title: "Backend Developer", source: "typed", requiredSkills: ["Python"], checks: [{ id: "skills_fit", label: "Skills", status: "partial", evidence: "3 of 4" }, { id: "x", status: "bogus" }] } }))
  assert.ok(a?.target)
  assert.equal(a.target.checks.length, 1)
})

test("score bands, section labels and copyable suggestions", () => {
  assert.deepEqual([95, 85, 84, 70, 69, 50, 49, 0].map(scoreBand), ["excellent", "excellent", "good", "good", "fair", "fair", "low", "low"])
  assert.equal(sectionLabel("experience", false), "Experience")
  assert.equal(sectionLabel("experience", true), "الخبرة")
  assert.equal(sectionLabel("other", false), "other")
  const text = suggestionsText(parseAnalysis(analysis())!, false)
  assert.match(text, /Resume assessment: 82\/100 \(Good\)/)
  assert.match(text, /1\. Quantified results: Add numbers/)
  assert.match(text, /Example: Cut load time by 35%/)
  assert.match(text, /- Email address/)
  assert.ok(!text.includes("SECRET"))
})

test("every server error code has a message in both languages", () => {
  for (const code of ["file_missing", "file_empty", "file_too_large", "unsupported_type", "type_mismatch", "encrypted", "no_text", "unreadable", "parser_unavailable", "invalid_request", "auth_required", "forbidden", "rate_limited", "ai_disabled", "x", undefined]) {
    assert.ok(errorNotice(code, false).length > 0, String(code))
    assert.match(errorNotice(code, true), /[؀-ۿ]/)
  }
  assert.match(errorNotice("file_too_large", false), /5 MB/)
})
