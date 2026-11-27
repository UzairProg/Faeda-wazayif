/**
 * Unit tests for the Skill Gap Analysis helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  DISCLAIMER,
  MAX_SKILLS,
  SKILL_GAP_FEATURE,
  addSkill,
  buildAnalyze,
  buildCareers,
  cleanSkills,
  errorNotice,
  formatWeeks,
  matchBand,
  parseCareers,
  parseSkillGap,
  removeSkill,
  sameSkills,
  statusMessage,
} from "../src/features/candidate/services/skill-gap.logic.ts"

const gap = (over: Record<string, unknown> = {}) => ({
  key: "sql", label: "SQL and relational databases", importance: "essential", why: "A core skill", partial: false, learn: ["Tables", "Joins", "Schema"],
  practice: "Design a 3-table database", weeks: [3, 4], buildsOn: [], note: "", suggestedSkill: "SQL", ...over,
})
const step = (over: Record<string, unknown> = {}) => ({
  order: 1, key: "sql", skill: "SQL and relational databases", suggestedSkill: "SQL", importance: "essential", why: "core", learn: ["a", "b", "c"], practice: "p", weeks: [3, 4],
  buildsOn: [], after: [], note: "", partial: false, ...over,
})
const payload = (over: Record<string, unknown> = {}) => ({
  type: "skill_gap", action: "analyze", status: "ok",
  target: { type: "career", key: "full_stack_developer", label: "Full Stack Developer", summary: "s" },
  currentSkills: ["HTML", "CSS"], profileSkills: ["HTML", "CSS"], usedOverride: false,
  summary: { matchPercent: 32, label: "4 of 18 target skills covered", totalRequirements: 18, counts: { essential: { have: 4, partial: 0, total: 8 }, important: { have: 0, partial: 1, total: 6 }, nice: { have: 0, partial: 0, total: 4 } } },
  matched: [{ key: "html", label: "HTML", importance: "essential", via: ["HTML"] }],
  partial: [gap({ key: "responsive", label: "Responsive design", importance: "important", partial: true })],
  gaps: { essential: [gap()], important: [gap({ key: "auth", label: "Authentication", importance: "important" })], nice: [] },
  importanceLabels: { essential: "Essential", important: "Important", nice: "Nice to have" },
  roadmap: { phases: [{ number: 1, importance: "essential", title: "Phase 1", goal: "g", steps: [step()], weeks: [3, 4], milestone: "m" }], totalWeeks: [3, 4], capstone: "Build an app", disclaimer: "does not guarantee", note: "estimates" },
  explanation: "e", disclaimer: "does not guarantee", estimateNote: "estimates",
  ...over,
})

test("feature name and request builders", () => {
  assert.equal(SKILL_GAP_FEATURE, "skill_gap")
  assert.deepEqual(JSON.parse(buildCareers()), { action: "careers" })
  const a = JSON.parse(buildAnalyze({ type: "career", key: "full_stack_developer" }, ["HTML", " html ", "CSS"]))
  assert.deepEqual([a.action, a.target.key, a.skills], ["analyze", "full_stack_developer", ["HTML", "CSS"]])
  assert.equal(JSON.parse(buildAnalyze({ type: "vacancy", jobId: 12 })).skills, undefined)
  assert.throws(() => buildAnalyze({ type: "vacancy", jobId: 0 }))
  assert.throws(() => buildAnalyze({ type: "career", key: "" }))
})

test("editing the skill list: clean, add, remove, compare", () => {
  assert.deepEqual(cleanSkills(["<b>HTML</b>", "html", "  CSS ", "", "x".repeat(100)]), ["HTML", "CSS", "x".repeat(40)])
  assert.equal(cleanSkills(Array.from({ length: 100 }, (_, i) => `s${i}`)).length, MAX_SKILLS)
  assert.deepEqual(addSkill(["HTML"], " Git "), ["HTML", "Git"])
  assert.deepEqual(addSkill(["HTML"], "html"), ["HTML"])
  assert.deepEqual(removeSkill(["HTML", "CSS"], "css"), ["HTML"])
  assert.ok(sameSkills(["HTML", "CSS"], ["css", "html"]))
  assert.ok(!sameSkills(["HTML"], ["HTML", "CSS"]))
})

test("parses a valid analysis", () => {
  const r = parseSkillGap(payload())
  assert.equal(r?.status, "ok")
  const a = r!.analysis!
  assert.equal(a.summary.matchPercent, 32)
  assert.equal(a.gaps.essential[0].suggestedSkill, "SQL")
  assert.equal(a.partial[0].partial, true)
  assert.deepEqual(a.roadmap.totalWeeks, [3, 4])
  assert.equal(a.roadmap.phases[0].steps[0].weeks[1], 4)
  assert.match(a.disclaimer, /does not guarantee/)
})

test("non-ok statuses carry no analysis; malformed payloads are rejected", () => {
  for (const s of ["vacancy_not_found", "vacancy_no_skills", "invalid_request", "error"]) assert.deepEqual(parseSkillGap({ type: "skill_gap", status: s }), { status: s, analysis: null })
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "smart_search" }, { type: "skill_gap", status: "weird" }, payload({ summary: null }), payload({ roadmap: null }), payload({ gaps: null }), payload({ summary: { matchPercent: "x" } })]) {
    assert.equal(parseSkillGap(bad), null)
  }
})

test("numbers are clamped and only whitelisted fields survive", () => {
  const a = parseSkillGap(payload({
    summary: { matchPercent: 450, label: "x", totalRequirements: 3, counts: {} },
    gaps: { essential: [gap({ weeks: [9, 2] }), gap({ importance: "weird" }), null, gap({ key: "", label: "x" })], important: [], nice: [] },
    roadmap: { phases: [{ number: 1, importance: "essential", steps: [step({ weeks: [1000, 5], email: "a@b.test" })], weeks: [1, 2] }, { importance: "nope", steps: [step()] }, { importance: "nice", steps: [] }], totalWeeks: [-5, 9999] },
    secret: "SECRET",
  }))!.analysis!
  assert.equal(a.summary.matchPercent, 100)
  assert.deepEqual(a.gaps.essential.map((g) => g.weeks), [[9, 9]])
  assert.equal(a.roadmap.phases.length, 1)
  assert.deepEqual(a.roadmap.phases[0].steps[0].weeks, [60, 60])
  assert.deepEqual(a.roadmap.totalWeeks, [0, 9999])
  assert.ok(!JSON.stringify(a).includes("SECRET"))
  assert.ok(!JSON.stringify(a).includes("a@b.test"))
})

test("careers list", () => {
  assert.equal(parseCareers({ type: "skill_gap", action: "careers", status: "ok", careers: [{ key: "x", label: "X", summary: "s", skillCount: 3 }, { key: "", label: "" }] })?.length, 1)
  assert.equal(parseCareers({ type: "skill_gap", action: "careers", status: "ok", careers: [] }), null)
  assert.equal(parseCareers(null), null)
})

test("bands, week formatting, messages and honesty", () => {
  assert.deepEqual([90, 70, 69, 40, 39, 0].map(matchBand), ["high", "high", "mid", "mid", "low", "low"])
  assert.equal(formatWeeks([1, 1], false), "1 week")
  assert.equal(formatWeeks([3, 5], false), "3–5 weeks")
  assert.equal(formatWeeks([3, 5], true), "3–5 أسابيع")
  for (const s of ["vacancy_not_found", "vacancy_no_skills", "invalid_request", "error"] as const) {
    assert.ok(statusMessage(s, false).length > 0)
    assert.match(statusMessage(s, true), /[؀-ۿ]/)
  }
  for (const code of ["auth_required", "forbidden", "rate_limited", "ai_disabled", "x", undefined]) {
    assert.ok(errorNotice(code, false).length > 0)
    assert.match(errorNotice(code, true), /[؀-ۿ]/)
  }
  assert.match(DISCLAIMER.en, /does not guarantee/)
  assert.match(DISCLAIMER.ar, /لا يضمن/)
})
