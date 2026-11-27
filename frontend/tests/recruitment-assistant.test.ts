/**
 * Unit tests for the Recruitment Assistant helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  DISCLAIMER,
  RECRUITMENT_FEATURE,
  buildAnalyze,
  buildVacancies,
  errorNotice,
  filterApplicants,
  parseAnalysis,
  parseVacancies,
  scoreBand,
  statusMessage,
  tierCounts,
  tierLabel,
} from "../src/features/company/services/recruitment-assistant.logic.ts"

const app = (over: Record<string, unknown> = {}) => ({
  applicationId: 1, candidateId: 10, unavailable: false, name: "Layla Ideal", headline: "Backend", city: "الرياض", yearsText: "3-5 سنوات", education: "Bachelor", skills: ["Python", "Flask"],
  isVerified: true, status: "applied", appliedAt: "2026-11-01T00:00:00", note: "Excited!", score: 100, matchedSkills: ["Python", "Flask", "PostgreSQL"], relatedSkills: [], missingSkills: [],
  factors: [{ key: "skills", label: "Required skills", weight: 55, points: 55, fit: 100, status: "met", detail: "3 matched" }], scoreCap: null, reasons: ["Lists 3 of 3"], cautions: [],
  reviewFlags: [{ code: "application_note", severity: "low", text: "Read the note" }], summary: "Backend; 3-5 سنوات of experience; lists 2 skills.", suggested: true, tier: "suggested", ...over,
})
const payload = (over: Record<string, unknown> = {}) => ({
  type: "recruitment_assistant", action: "analyze", status: "ok",
  job: { id: 5, title: "Backend Developer", town: "Riyadh", requirements: { skills: ["Python", "Flask", "PostgreSQL"], experience: "2+ years", education: "Bachelor's" } },
  applications: [app(), app({ applicationId: 2, name: "Nora Partial", score: 63, suggested: false, tier: "lower_match", reviewFlags: [] }), app({ applicationId: 3, unavailable: true, name: "", score: null, suggested: false, tier: "unavailable", reviewFlags: [{ code: "account_unavailable", severity: "high", text: "Account unavailable" }] })],
  overview: { total: 4, summarised: 2, teamApplications: 1, unavailable: 1, suggested: 1, needsReview: 1, truncated: false },
  shortlist: { applicationIds: [1], threshold: 60, size: 5, status: "suggestion", rule: "Applicants with a match score of at least 60" },
  criteria: { items: [{ key: "skills", label: "Required skills", weight: 55, description: "d" }], note: "Not used: name, gender" },
  employerControl: "Nothing was shortlisted, rejected, contacted or hired.", disclaimer: DISCLAIMER.en, ...over,
})

test("feature name and request builders", () => {
  assert.equal(RECRUITMENT_FEATURE, "recruitment_assistant")
  assert.deepEqual(JSON.parse(buildVacancies()), { action: "vacancies" })
  assert.deepEqual(JSON.parse(buildAnalyze(12.9, 500, 99)), { action: "analyze", jobId: 12, threshold: 100, shortlistSize: 15 })
  assert.equal(JSON.parse(buildAnalyze(3)).threshold, 60)
  for (const bad of [0, -1, NaN]) assert.throws(() => buildAnalyze(bad))
})

test("parses vacancies", () => {
  const v = parseVacancies({ type: "recruitment_assistant", action: "vacancies", status: "ok", vacancies: [{ id: 5, title: "Backend Developer", town: "Riyadh", status: "approved", applications: 9 }, { id: 0, title: "x" }, null] })!
  assert.equal(v.length, 1)
  assert.equal(v[0].applications, 9)
  assert.equal(parseVacancies(null), null)
  assert.equal(parseVacancies({ type: "recruitment_assistant", action: "vacancies", status: "error" }), null)
})

test("parses an analysis with summaries, flags and the suggested shortlist", () => {
  const a = parseAnalysis(payload())!
  assert.equal(a.status, "ok")
  assert.equal(a.job!.requirements.experience, "2+ years")
  assert.equal(a.applications.length, 3)
  assert.deepEqual([a.applications[0].tier, a.applications[0].suggested, a.applications[0].matchedSkills.length], ["suggested", true, 3])
  assert.equal(a.applications[2].unavailable, true)
  assert.equal(a.applications[2].name, "")
  assert.deepEqual(a.shortlist.applicationIds, [1])
  assert.equal(a.overview.teamApplications, 1)
  assert.match(a.employerControl, /Nothing was shortlisted/)
})

test("non-ok statuses carry no applications", () => {
  for (const s of ["job_not_found", "invalid_request", "error"]) {
    const a = parseAnalysis({ type: "recruitment_assistant", action: "analyze", status: s, applications: [app()], job: { id: 1 } })!
    assert.deepEqual([a.status, a.applications.length, a.job], [s, 0, null])
  }
  assert.equal(parseAnalysis({ ...payload(), status: "no_applications", applications: [] })!.applications.length, 0)
})

test("rejects malformed payloads", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "skill_gap" }, payload({ status: "weird" }), payload({ job: null }), payload({ overview: null }), payload({ shortlist: null }), { ...payload(), action: "vacancies" }]) {
    assert.equal(parseAnalysis(bad), null)
  }
})

test("only whitelisted fields survive: no e-mail, phone, CV or private data can reach the screen", () => {
  const a = parseAnalysis(payload({ applications: [app({ email: "a@b.test", mobile: "+9665", cv: "secret_cv.pdf", about: "SECRET-ABOUT", gpa: "3.97", expected_salary: 99999 })], secret: "SECRET" }))!
  const blob = JSON.stringify(a)
  for (const leak of ["a@b.test", "+9665", "secret_cv.pdf", "SECRET", "3.97", "99999"]) assert.ok(!blob.includes(leak), leak)
})

test("numbers are clamped, malformed applicants dropped, unavailable accounts expose nothing", () => {
  const a = parseAnalysis(payload({ applications: [app({ score: 900 }), app({ applicationId: "x" }), app({ name: "", applicationId: 7 }), null, app({ applicationId: 8, unavailable: true, name: "Leaky Name", skills: ["Python"], note: "n", score: 50, headline: "h" })] }))!
  assert.deepEqual(a.applications.map((x) => x.applicationId), [1, 8])
  assert.equal(a.applications[0].score, 100)
  const gone = a.applications[1]
  assert.deepEqual([gone.name, gone.skills, gone.note, gone.score, gone.headline, gone.suggested], ["", [], "", null, "", false])
})

test("filters, counts, bands and labels", () => {
  const a = parseAnalysis(payload())!
  assert.deepEqual(tierCounts(a.applications), { all: 3, suggested: 1, needs_review: 0, lower_match: 1, unavailable: 1 })
  assert.deepEqual(filterApplicants(a.applications, "suggested").map((x) => x.applicationId), [1])
  assert.equal(filterApplicants(a.applications, "all").length, 3)
  assert.deepEqual([90, 80, 79, 60, 59, 40, 39].map(scoreBand), ["strong", "strong", "good", "good", "fair", "fair", "low"])
  assert.equal(tierLabel("suggested", false), "Suggested for review")
  assert.match(tierLabel("needs_review", true), /[؀-ۿ]/)
  assert.ok(!/reject/i.test(tierLabel("lower_match", false)))
})

test("messages and honesty", () => {
  for (const s of ["no_applications", "job_not_found", "invalid_request", "error"] as const) {
    assert.ok(statusMessage(s, false).length > 0)
    assert.match(statusMessage(s, true), /[؀-ۿ]/)
  }
  assert.equal(statusMessage("ok", false), "")
  for (const code of ["auth_required", "forbidden", "rate_limited", "ai_disabled", "x", undefined]) {
    assert.ok(errorNotice(code, false).length > 0)
    assert.match(errorNotice(code, true), /[؀-ۿ]/)
  }
  assert.match(DISCLAIMER.en, /every decision is yours/)
  assert.match(DISCLAIMER.ar, /كل قرار يعود إليك/)
})
