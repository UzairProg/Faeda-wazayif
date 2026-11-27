/**
 * Unit tests for the AI Candidate Recommendations helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  CANDIDATE_FEATURE,
  buildCandidateRequest,
  buildCompareRequest,
  countText,
  factorTone,
  errorNotice,
  parseCandidateRecommendations,
  scoreBand,
  selectableJobs,
  statusMessage,
} from "../src/features/company/services/candidate-recommendations.logic.ts"

const card = (over: Record<string, unknown> = {}) => ({
  candidateId: 7,
  name: "Layla Ideal",
  headline: "Backend Software Development",
  city: "الرياض",
  yearsOfExperience: "3-5 years",
  education: "Bachelor's",
  skills: ["Python", "Flask"],
  isVerified: true,
  source: "pool",
  score: 94,
  matchedSkills: ["Python", "Flask", "PostgreSQL"],
  relatedSkills: [],
  missingSkills: [],
  reasons: ["Lists 3 of the 3 required skills"],
  cautions: [],
  factors: [
    { key: "skills", label: "Required skills", weight: 61, points: 61, fit: 100, status: "met", detail: "3 matched, 0 related (half credit), 0 missing, of 3 required" },
    { key: "experience", label: "Experience", weight: 22, points: 22, fit: 100, status: "met", detail: "Profile: 3-5 years · Vacancy: 2+ years" },
    { key: "education", label: "Education level", weight: 0, points: 0, fit: null, status: "not_scored", detail: "Not scored" },
  ],
  scoreCap: null,
  ...over,
})
const payload = (over: Record<string, unknown> = {}) => ({
  type: "candidate_recommendations",
  status: "ok",
  job: { id: 5, title: "Backend Developer", town: "Riyadh", requiredSkills: ["Python", "Flask", "PostgreSQL"], experience: "2+ years", education: "" },
  candidates: [card()],
  poolSize: 6,
  notice: "These suggestions are not a hiring decision.",
  criteria: { items: [{ key: "skills", label: "Required skills", weight: 55, description: "d" }], note: "Not used: name, gender" },
  ...over,
})

test("feature name matches the backend", () => {
  assert.equal(CANDIDATE_FEATURE, "candidate_recommendations")
})

test("request message carries only a vacancy id (and an optional scope)", () => {
  assert.equal(buildCandidateRequest(12), "JOB:12")
  assert.equal(buildCandidateRequest(12, "applied"), "JOB:12 SCOPE:applied")
  assert.equal(buildCandidateRequest(12.9), "JOB:12")
  for (const bad of [0, -3, NaN]) assert.throws(() => buildCandidateRequest(bad))
})

test("parses a valid payload", () => {
  const r = parseCandidateRecommendations(payload())
  assert.ok(r)
  assert.equal(r.status, "ok")
  assert.equal(r.job?.title, "Backend Developer")
  assert.equal(r.candidates.length, 1)
  assert.equal(r.candidates[0].matchedSkills.length, 3)
  assert.equal(r.candidates[0].isVerified, true)
})

test("rejects anything that is not a candidate-recommendation payload", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "job_recommendations", status: "ok" }, payload({ status: "weird" })]) {
    assert.equal(parseCandidateRecommendations(bad), null)
  }
})

test("only whitelisted fields survive: e-mail, phone, CV and notes never reach the UI", () => {
  const dirty = card({ email: "a@b.test", mobile: "+9665", cv: "cv.pdf", about: "SECRET", gpa: "3.9", expected_salary: 9 })
  const r = parseCandidateRecommendations(payload({ candidates: [dirty] }))
  assert.ok(r)
  const blob = JSON.stringify(r)
  for (const leak of ["a@b.test", "+9665", "cv.pdf", "SECRET", "3.9"]) assert.ok(!blob.includes(leak), leak)
  assert.deepEqual(Object.keys(r.candidates[0]).sort(), Object.keys(card()).sort())
})

test("malformed cards are dropped, scores clamped, lists capped", () => {
  const r = parseCandidateRecommendations(
    payload({ candidates: [card({ score: 250 }), card({ candidateId: "x" }), null, card({ name: "" }), card({ candidateId: 8, score: -4, skills: Array(40).fill("a") })] })
  )
  assert.ok(r)
  assert.deepEqual(r.candidates.map((c) => c.score), [100, 0])
  assert.equal(r.candidates[1].skills.length, 12)
})

test("non-ok statuses never render candidates", () => {
  const r = parseCandidateRecommendations(payload({ status: "job_not_found", job: null }))
  assert.ok(r)
  assert.deepEqual(r.candidates, [])
  assert.equal(r.job, null)
})

test("score bands", () => {
  assert.deepEqual([95, 80, 79, 60, 59, 40, 39, 0].map(scoreBand), ["strong", "strong", "good", "good", "partial", "partial", "low", "low"])
})

test("closed and archived vacancies are not offered for matching", () => {
  const jobs = [
    { id: 1, title: "A", status: "approved" },
    { id: 2, title: "B", status: "closed" },
    { id: 3, title: "C" },
    { id: 4, title: "", status: "approved" },
    { id: 5, title: "E", status: "Archived" },
  ]
  assert.deepEqual(selectableJobs(jobs).map((j) => j.id), [1, 3])
})

test("count text uses correct Arabic number grammar", () => {
  assert.equal(countText(5, 6, true), "5 مرشحين مقترحاً من 6 ملفات متاحاً لك")
  assert.equal(countText(1, 1, true), "مرشح واحد مقترحاً من ملف واحد متاحاً لك")
  assert.equal(countText(12, 40, true), "12 مرشحاً مقترحاً من 40 ملفاً متاحاً لك")
  assert.equal(countText(1, 1, false), "1 suggested from 1 profile you may view")
  assert.equal(countText(5, 6, false), "5 suggested from 6 profiles you may view")
})

test("messages exist in both languages", () => {
  for (const s of ["no_candidates", "job_not_found", "job_has_no_requirements", "invalid_request", "error"] as const) {
    assert.ok(statusMessage(s, "Backend", false).length > 0)
    assert.ok(/[؀-ۿ]/.test(statusMessage(s, "Backend", true)))
  }
  assert.equal(statusMessage("ok", "x", false), "")
  for (const code of ["auth_required", "forbidden", "rate_limited", "ai_disabled", "other", undefined]) {
    assert.ok(errorNotice(code, false).length > 0)
    assert.ok(/[؀-ۿ]/.test(errorNotice(code, true)))
  }
})

test("breakdown factors and criteria are parsed with clamped numbers", () => {
  const r = parseCandidateRecommendations(payload())
  assert.ok(r)
  assert.deepEqual(r.candidates[0].factors.map((f) => f.key), ["skills", "experience", "education"])
  assert.equal(r.candidates[0].factors[2].fit, null)
  assert.equal(r.candidates[0].scoreCap, null)
  assert.equal(r.criteria?.items[0].label, "Required skills")
  assert.match(r.criteria?.note ?? "", /Not used/)
  const dirty = parseCandidateRecommendations(
    payload({ candidates: [card({ factors: [{ key: "skills", label: "x", weight: 900, points: -5, fit: 250, status: "met", detail: "d", email: "a@b.test" }, { key: "x", status: "bogus", weight: 1, points: 1 }, null], scoreCap: 79 })] })
  )
  assert.ok(dirty)
  const f = dirty.candidates[0].factors
  assert.equal(f.length, 1)
  assert.deepEqual([f[0].weight, f[0].points, f[0].fit], [100, 0, 100])
  assert.ok(!JSON.stringify(dirty).includes("a@b.test"))
  assert.equal(dirty.candidates[0].scoreCap, 79)
})

test("compare request and factor tones", () => {
  assert.equal(buildCompareRequest(3, 9), "JOB:3 CANDIDATE:9")
  assert.throws(() => buildCompareRequest(0, 9))
  assert.throws(() => buildCompareRequest(3, NaN))
  assert.deepEqual((["met", "partial", "unmet", "not_scored"] as const).map(factorTone), ["good", "mid", "low", "muted"])
  assert.ok(statusMessage("candidate_not_available", "x", false).length > 0)
})
