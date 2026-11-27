/**
 * Unit tests for the Interview Preparation helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  ANSWER_MAX_CHARS,
  INTERVIEW_FEATURE,
  buildAnswer,
  buildRoles,
  buildSkip,
  buildStart,
  buildSummary,
  cleanAnswer,
  errorNotice,
  parseAnswer,
  parseRoles,
  parseStart,
  parseSummary,
  scoreBand,
  toResult,
  wordCount,
} from "../src/features/candidate/services/interview-prep.logic.ts"

const q = (over: Record<string, unknown> = {}) => ({ id: "py-01", number: 1, total: 5, type: "technical", topic: "Data structures", level: "junior", text: "What is a list?", guidance: "Aim for 3-6 sentences", language: "en", ...over })
const evaluation = (over: Record<string, unknown> = {}) => ({
  questionId: "py-01",
  score: 88,
  label: "Strong",
  criteria: [
    { key: "concepts", label: "Technical accuracy", weight: 60, score: 100, status: "good", comment: "You covered 4 of 4" },
    { key: "examples", label: "Examples", weight: 0, score: null, status: "not_scored", comment: "n/a" },
  ],
  strengths: [{ title: "Clarity", detail: "Clear" }],
  improvements: [{ title: "Examples", suggestion: "Add an example" }],
  covered: ["mutable vs immutable"],
  missed: ["hashable"],
  flags: [],
  hint: "Lists are mutable...",
  words: 55,
  disclaimer: "Practice only",
  ...over,
})
const env = (action: string, over: Record<string, unknown> = {}) => ({ type: "interview_prep", action, status: "ok", ...over })

test("feature name and request builders", () => {
  assert.equal(INTERVIEW_FEATURE, "interview_prep")
  assert.deepEqual(JSON.parse(buildRoles()), { action: "roles" })
  const s = JSON.parse(buildStart({ title: "  Junior Python Developer ", mode: "mixed", count: 50, seed: 7.9, exclude: ["a"] }))
  assert.deepEqual([s.action, s.title, s.count, s.seed, s.mode], ["start", "Junior Python Developer", 8, 7, "mixed"])
  assert.equal(JSON.parse(buildStart({ mode: "hr", count: 1, seed: 1 })).count, 3)
  const a = JSON.parse(buildAnswer(["py-01"], 0, "  my answer\u0000 ", "T"))
  assert.deepEqual([a.action, a.index, a.answer], ["answer", 0, "my answer"])
  assert.equal(JSON.parse(buildSkip(["py-01"], 0, "T")).skip, true)
  assert.equal(JSON.parse(buildSummary(["py-01"], [{ id: "py-01", score: 5 }], "T")).action, "summary")
})

test("answers are cleaned and capped, words are counted", () => {
  assert.equal(cleanAnswer("x".repeat(5000)).length, ANSWER_MAX_CHARS)
  assert.equal(wordCount("A list is mutable, you can't change tuples."), 8)
  assert.equal(wordCount("   "), 0)
  assert.equal(wordCount("القائمة قابلة للتعديل"), 3)
})

test("parses roles, start, answer and summary", () => {
  const roles = parseRoles(env("roles", { roles: [{ key: "python_developer", label: "Python Developer", technicalQuestions: 16 }, { key: "", label: "x" }], counts: [3, 5, 99], disclaimer: "d" }))
  assert.ok(roles)
  assert.equal(roles.roles.length, 1)
  assert.deepEqual(roles.counts, [3, 5])
  const start = parseStart(env("start", { session: { roleKey: "python_developer", roleLabel: "Python Developer", title: "Python Developer", level: "junior", mode: "mixed", plan: ["py-01", "hr-01"], generic: false }, question: q(), note: "", disclaimer: "d" }))
  assert.ok(start)
  assert.deepEqual([start.session.total, start.question.number, start.session.level], [2, 1, "junior"])
  const ans = parseAnswer(env("answer", { index: 0, skipped: false, evaluation: evaluation(), next: q({ id: "hr-01", number: 2 }), finished: false }))
  assert.ok(ans?.evaluation)
  assert.equal(ans.next?.id, "hr-01")
  const last = parseAnswer(env("answer", { index: 4, skipped: false, evaluation: evaluation(), next: null, finished: true }))
  assert.equal(last?.finished, true)
  const skip = parseAnswer(env("answer", { index: 1, skipped: true, evaluation: null, next: q({ number: 3 }), finished: false }))
  assert.equal(skip?.skipped, true)
  const sum = parseSummary(env("summary", { summary: { overall: 72, label: "Good", answered: 4, total: 5, questions: [{ id: "py-01", topic: "t", type: "technical", score: 80, skipped: false, label: "Strong", text: "q" }, { id: "py-02", score: null, skipped: true, label: "Skipped", text: "q2" }], strengths: [{ key: "clarity", label: "Clarity", score: 90 }], focus: [{ key: "examples", label: "Examples", score: 30, tip: "Add examples" }], reviewTopics: ["hashable"], nextSteps: ["Practise again"], disclaimer: "d" } }))
  assert.ok(sum)
  assert.deepEqual([sum.overall, sum.questions[1].score, sum.questions[1].skipped], [72, null, true])
})

test("rejects malformed or wrong-action payloads", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "smart_search" }, env("roles", { status: "error" })]) {
    assert.equal(parseRoles(bad), null)
    assert.equal(parseStart(bad), null)
    assert.equal(parseAnswer(bad), null)
    assert.equal(parseSummary(bad), null)
  }
  assert.equal(parseStart(env("roles")), null)
  assert.equal(parseAnswer(env("answer", { index: 0, skipped: false, evaluation: { score: "x" }, next: null })), null)
  assert.equal(parseAnswer(env("answer", { index: 0, skipped: false, evaluation: evaluation(), next: { id: "x" } })), null)
  assert.equal(parseStart(env("start", { session: { plan: [] }, question: q() })), null)
})

test("numbers are clamped and only whitelisted fields survive", () => {
  const ans = parseAnswer(env("answer", { index: 0, skipped: false, evaluation: evaluation({ score: 250, answerText: "SECRET", criteria: [{ key: "c", label: "c", weight: 900, score: -4, status: "good", comment: "x", email: "a@b.test" }, { key: "d", status: "bogus", weight: 1 }] }), next: null }))
  assert.ok(ans?.evaluation)
  assert.equal(ans.evaluation.score, 100)
  assert.equal(ans.evaluation.criteria.length, 1)
  assert.deepEqual([ans.evaluation.criteria[0].weight, ans.evaluation.criteria[0].score], [100, 0])
  assert.ok(!JSON.stringify(ans).includes("SECRET"))
  assert.ok(!JSON.stringify(ans).includes("a@b.test"))
})

test("results sent for the summary hold only scores, criteria and missed topics", () => {
  const ev = parseAnswer(env("answer", { index: 0, skipped: false, evaluation: evaluation(), next: null }))!.evaluation!
  assert.deepEqual(toResult(ev), { id: "py-01", score: 88, criteria: { concepts: 100 }, missed: ["hashable"] })
  assert.ok(!JSON.stringify(toResult(ev)).includes("answer"))
})

test("score bands and error messages", () => {
  assert.deepEqual([95, 80, 79, 65, 64, 45, 44, 0].map(scoreBand), ["strong", "strong", "good", "good", "fair", "fair", "low", "low"])
  for (const code of ["auth_required", "forbidden", "rate_limited", "ai_disabled", "invalid_request", "x", undefined]) {
    assert.ok(errorNotice(code, false).length > 0)
    assert.match(errorNotice(code, true), /[؀-ۿ]/)
  }
})
