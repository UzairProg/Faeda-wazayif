/**
 * Unit tests for the Career Guidance helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  CAREER_GUIDANCE_FEATURE,
  DISCLAIMER,
  TEXT_MAX,
  buildExplore,
  buildGuide,
  cleanText,
  errorNotice,
  fitTone,
  formatWeeks,
  parseExplore,
  parseGuidance,
} from "../src/features/candidate/services/career-guidance.logic.ts"

const direction = (over: Record<string, unknown> = {}) => ({
  key: "machine_learning_engineer", label: "Machine Learning Engineer", summary: "Builds models", score: 72, fit: "Strong fit",
  factors: [{ key: "skills", label: "Your skills", weight: 59, fit: 51, detail: "2 of 10" }, { key: "interests", label: "Interests", weight: 41, fit: 100, detail: "AI" }, { key: "education", label: "Education", weight: 0, fit: null, detail: "Not scored" }],
  matchedSkills: ["Python", "SQL"], partlyMatched: ["Machine learning"], why: ["Your skills cover 2 of 10", "Matches your interest in AI"], detailed: true,
  skillsToDevelop: [{ label: "Machine learning", importance: "essential", why: "core", learn: ["a", "b"], practice: "Train a model", weeks: [3, 5], note: "", suggestedSkill: "Machine Learning" }],
  vacancies: [{ id: 5, title: "Machine Learning Engineer", company: "Acme", town: "Riyadh", match: "title", youHave: ["Python"], youMiss: ["TensorFlow"] }], vacancyCount: 1,
  marketSkills: [{ skill: "Python", count: 3, youHave: true }], nextSteps: ["Start with Machine learning", "Open the Skill Gap Analysis"], skillGapTarget: "machine_learning_engineer", ...over,
})
const common = {
  completeness: { percent: 75, present: ["skills", "interests", "education"], missing: [{ key: "experience", hint: "Add your years of experience" }] },
  inputs: { skills: ["Python", "SQL"], profileSkills: ["Python"], usedOverride: true, interests: "AI", goal: "", education: true, yearsKnown: false, field: "" },
  disclaimer: DISCLAIMER.en,
}
const payload = (over: Record<string, unknown> = {}) => ({
  type: "career_guidance", action: "guide", status: "ok", directions: [direction()],
  others: [{ key: "frontend_developer", label: "Frontend Developer", summary: "UI", score: 15, fit: "A stretch for now", matchedSkills: [], why: ["x"] }], ...common, ...over,
})

test("feature name and request builders", () => {
  assert.equal(CAREER_GUIDANCE_FEATURE, "career_guidance")
  const g = JSON.parse(buildGuide({ skills: ["Python"], interests: " <b>AI</b> ", goal: "x".repeat(1000) }))
  assert.deepEqual([g.action, g.skills, g.interests], ["guide", ["Python"], "AI"])
  assert.equal(g.goal.length, TEXT_MAX)
  assert.equal(JSON.parse(buildGuide()).skills, undefined)
  assert.equal(JSON.parse(buildExplore("data_engineer", { interests: "data" })).career, "data_engineer")
  assert.throws(() => buildExplore(""))
  assert.equal(cleanText("  a   <i>b</i>  c "), "a b c")
})

test("parses a valid guidance response", () => {
  const g = parseGuidance(payload())
  assert.ok(g)
  assert.equal(g.status, "ok")
  assert.equal(g.directions[0].label, "Machine Learning Engineer")
  assert.equal(g.directions[0].factors[2].fit, null)
  assert.equal(g.directions[0].vacancies[0].youMiss[0], "TensorFlow")
  assert.equal(g.others[0].score, 15)
  assert.equal(g.completeness.missing[0].key, "experience")
  assert.equal(g.inputs.usedOverride, true)
})

test("needs_info and limited statuses are accepted with their messages", () => {
  const n = parseGuidance(payload({ status: "needs_info", directions: [], message: "We need a little more" }))
  assert.equal(n?.status, "needs_info")
  assert.equal(n?.message, "We need a little more")
  const l = parseGuidance(payload({ status: "limited", directions: [], fieldVacancies: [{ id: 3, title: "Gardener", town: "Riyadh" }, { id: 0, title: "bad" }] }))
  assert.equal(l?.fieldVacancies.length, 1)
})

test("rejects malformed responses", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "skill_gap" }, payload({ status: "weird" }), payload({ completeness: null }), payload({ inputs: null }), { ...payload(), action: "explore" }]) {
    assert.equal(parseGuidance(bad), null)
  }
})

test("numbers are clamped, malformed items dropped and unknown fields ignored", () => {
  const g = parseGuidance(payload({
    directions: [direction({ score: 900, factors: [{ key: "skills", weight: 900, fit: -5, label: "x", detail: "y" }, null], vacancies: [{ id: "x", title: "no id" }, { id: 1, title: "ok", match: "weird" }], email: "a@b.test" }), direction({ key: "" }), null],
    secret: "SECRET",
  }))!
  assert.equal(g.directions.length, 1)
  assert.equal(g.directions[0].score, 100)
  assert.deepEqual([g.directions[0].factors[0].weight, g.directions[0].factors[0].fit], [100, 0])
  assert.equal(g.directions[0].vacancies.length, 1)
  assert.equal(g.directions[0].vacancies[0].match, "title")
  assert.ok(!JSON.stringify(g).includes("SECRET"))
  assert.ok(!JSON.stringify(g).includes("a@b.test"))
})

test("explore response must be a detailed direction", () => {
  const ok = parseExplore({ type: "career_guidance", action: "explore", status: "ok", direction: direction() })
  assert.equal(ok?.key, "machine_learning_engineer")
  assert.equal(parseExplore({ type: "career_guidance", action: "explore", status: "ok", direction: direction({ detailed: false }) }), null)
  assert.equal(parseExplore({ type: "career_guidance", action: "explore", status: "invalid_request" }), null)
  assert.equal(parseExplore(null), null)
})

test("fit tones, week formatting, messages and honesty", () => {
  assert.deepEqual([90, 70, 69, 50, 49, 30, 29, 0].map(fitTone), ["strong", "strong", "good", "good", "explore", "explore", "stretch", "stretch"])
  assert.equal(formatWeeks([1, 1], false), "1 week")
  assert.equal(formatWeeks([3, 5], true), "3–5 أسابيع")
  for (const code of ["auth_required", "forbidden", "rate_limited", "ai_disabled", "x", undefined]) {
    assert.ok(errorNotice(code, false).length > 0)
    assert.match(errorNotice(code, true), /[؀-ۿ]/)
  }
  assert.match(DISCLAIMER.en, /not predictions/)
  assert.match(DISCLAIMER.ar, /ليست تنبؤات/)
})
