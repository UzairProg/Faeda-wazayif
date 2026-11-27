/**
 * Unit tests for the Market Value (salary estimator) helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  DISCLAIMER,
  MARKET_VALUE_FEATURE,
  addSkill,
  ageText,
  buildEstimate,
  buildOptions,
  confidenceTone,
  errorNotice,
  formProblemMessage,
  formatMoney,
  medianPosition,
  parseEstimate,
  parseOptions,
  removeSkill,
  validateForm,
} from "../src/features/candidate/services/market-value.logic.ts"

const form = (over: Record<string, unknown> = {}) => ({ title: "Python Developer", location: "Riyadh", years: "3", industry: "", skills: ["Django", "PostgreSQL"], ...over }) as never
const src = (over: Record<string, unknown> = {}) => ({ id: "faeda_vacancies", name: "FAEDA published vacancies", type: "Employer-stated", approved: true, records: 6, newestDays: 20, oldestDays: 45, note: "n", ...over })
const payload = (over: Record<string, unknown> = {}) => ({
  type: "market_value", action: "estimate", status: "ok", currency: "SAR", period: "monthly", periodNote: "Gross monthly amounts in SAR",
  estimate: { low: 14000, median: 16000, high: 18000, observedMin: 10000, observedMax: 22000, sampleSize: 6 },
  basis: "the middle 50%", headlineSource: "vacancies",
  confidence: { level: 2, label: "Moderate", reasons: ["6 comparable records used"], note: "never rated high" },
  factors: [{ key: "role", label: "Role match", detail: "same role: 6", effect: "counts fully" }, { key: "skills", label: "Your skills", detail: "0 of 6", effect: "", skills: [{ skill: "Django", listing: 0, observedDifferencePercent: null }] }],
  freshness: { newestDays: 20, oldestDays: 45, stale: false },
  crossCheck: { source: "Survey", role: "Full Stack Developer", low: 12000, high: 20000, overlaps: true, note: "context only" },
  sampleVacancies: [{ title: "Python Developer", town: "Riyadh", min: 10000, max: 14000, ageDays: 20 }],
  sources: [src(), src({ id: "benchmark:x", name: "Survey", provider: "Authority", url: "https://example.test/s", published: "2026-Q2", records: 1, newestDays: 238 })],
  skippedRecords: [{ record: "Cloud Architect (Eastern Province)", reason: "different role" }],
  howCalculated: ["Found 6 vacancies"], limitations: ["Not an offer", "Ranges are advertised"], disclaimer: DISCLAIMER.en, message: "", suggestions: [],
  input: { title: "Python Developer", location: "Riyadh", years: 3, industry: "", skills: ["Django", "PostgreSQL"] },
  ...over,
})

test("feature name and request builders", () => {
  assert.equal(MARKET_VALUE_FEATURE, "market_value")
  assert.deepEqual(JSON.parse(buildOptions()), { action: "options" })
  const r = JSON.parse(buildEstimate(form({ title: " <b>Python</b> Developer ", skills: ["Django", "django", " PostgreSQL ", "<i>x</i>"] })))
  assert.deepEqual([r.action, r.title, r.location, r.years, r.skills], ["estimate", "Python Developer", "Riyadh", 3, ["Django", "PostgreSQL", "x"]])
  assert.throws(() => buildEstimate(form({ title: "" })))
  assert.throws(() => buildEstimate(form({ years: "abc" })))
})

test("form validation", () => {
  assert.equal(validateForm(form()), null)
  assert.equal(validateForm(form({ title: " " })), "title")
  assert.equal(validateForm(form({ title: "<b></b>" })), "title")
  for (const y of ["", "abc", "-1", "51"]) assert.equal(validateForm(form({ years: y })), "years", y)
  for (const y of ["0", "3", "3.5", "50"]) assert.equal(validateForm(form({ years: y })), null, y)
  assert.match(formProblemMessage("title", false), /job title/)
  assert.match(formProblemMessage("years", true), /[؀-ۿ]/)
})

test("skills list editing", () => {
  assert.deepEqual(addSkill(["Django"], " PostgreSQL "), ["Django", "PostgreSQL"])
  assert.deepEqual(addSkill(["Django"], "django"), ["Django"])
  assert.deepEqual(addSkill(["Django"], "  "), ["Django"])
  assert.deepEqual(removeSkill(["Django", "SQL"], "sql"), ["Django"])
})

test("parses a valid estimate with its sources and limitations", () => {
  const r = parseEstimate(payload())!
  assert.equal(r.status, "ok")
  assert.deepEqual([r.estimate!.low, r.estimate!.median, r.estimate!.high, r.currency, r.period], [14000, 16000, 18000, "SAR", "monthly"])
  assert.equal(r.confidence!.label, "Moderate")
  assert.equal(r.sources.length, 2)
  assert.equal(r.sources[1].url, "https://example.test/s")
  assert.equal(r.crossCheck!.overlaps, true)
  assert.equal(r.limitations.length, 2)
  assert.equal(r.factors[1].skills[0].skill, "Django")
  assert.match(r.disclaimer, /not a guaranteed/)
})

test("insufficient data and unsupported location carry no figures", () => {
  const i = parseEstimate({ type: "market_value", action: "estimate", status: "insufficient_data", currency: "SAR", message: "not enough", suggestions: ["Try a broader title"], found: { vacancies: 2, benchmarks: 0 }, estimate: { low: 1, median: 2, high: 3 }, sources: [src()] })!
  assert.equal(i.estimate, null)
  assert.equal(i.confidence, null)
  assert.deepEqual(i.found, { vacancies: 2, benchmarks: 0 })
  assert.equal(parseEstimate({ type: "market_value", action: "estimate", status: "unsupported_location", message: "m" })!.estimate, null)
})

test("rejects malformed payloads; numbers are clamped and ordered; unsafe URLs dropped", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "skill_gap" }, payload({ status: "weird" }), payload({ estimate: null }), payload({ confidence: null }), { ...payload(), action: "options" }]) {
    assert.equal(parseEstimate(bad), null)
  }
  const r = parseEstimate(payload({ estimate: { low: 20000, median: 99999, high: 10000, observedMin: -5, observedMax: 1, sampleSize: -3 }, confidence: { level: 9, label: "x", reasons: [], note: "" }, currency: "sar!", secret: "SECRET",
    sources: [src({ url: "javascript:alert(1)" }), { id: "", name: "" }] }))!
  assert.deepEqual([r.estimate!.low, r.estimate!.median, r.estimate!.high], [20000, 20000, 20000])     // high is never below low; median stays inside
  assert.equal(r.estimate!.observedMin, 0)
  assert.equal(r.estimate!.sampleSize, 0)
  assert.equal(r.confidence!.level, 3)
  assert.equal(r.currency, "SAR")
  assert.equal(r.sources.length, 1)
  assert.equal(r.sources[0].url, "")
  assert.ok(!JSON.stringify(r).includes("SECRET"))
})

test("options (profile defaults) are parsed", () => {
  const o = parseOptions({ type: "market_value", action: "options", status: "ok", profile: { skills: ["Python"], years: 4, location: "Riyadh", industry: "Software" }, cities: [{ key: "riyadh", label: "Riyadh" }, { key: "" }], sources: [src()], limitations: ["l"], disclaimer: "d" })!
  assert.deepEqual(o.profile, { skills: ["Python"], years: 4, location: "Riyadh", industry: "Software" })
  assert.equal(o.cities.length, 1)
  assert.equal(parseOptions(null), null)
  assert.equal(parseOptions({ type: "market_value", action: "options", status: "error" }), null)
})

test("money, freshness and range helpers", () => {
  assert.match(formatMoney(14000, "SAR", false), /SAR\s?14,000/)
  assert.match(formatMoney(14000, "SAR", true), /14,?000/)
  assert.match(formatMoney(5, "bad", false), /5/)
  assert.deepEqual([null, 0, 1, 45, 120, 900].map((d) => ageText(d, false)), ["date unknown", "today", "1 day ago", "45 days ago", "4 months ago", "2.5 years ago"])
  assert.match(ageText(45, true), /[؀-ۿ]/)
  assert.equal(medianPosition({ low: 10, median: 15, high: 20, observedMin: 0, observedMax: 0, sampleSize: 3 }), 50)
  assert.equal(medianPosition({ low: 10, median: 10, high: 10, observedMin: 0, observedMax: 0, sampleSize: 3 }), 50)
  assert.deepEqual([0, 1, 2, 3].map(confidenceTone), ["low", "low", "mid", "good"])
  for (const code of ["auth_required", "forbidden", "rate_limited", "ai_disabled", "x", undefined]) {
    assert.ok(errorNotice(code, false).length > 0)
    assert.match(errorNotice(code, true), /[؀-ۿ]/)
  }
  assert.match(DISCLAIMER.ar, /ليس راتباً مضموناً/)
})
