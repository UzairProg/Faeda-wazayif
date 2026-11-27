/**
 * Unit tests for the Hiring Insights helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  INSIGHTS_FEATURE,
  ageLabel,
  buildInsights,
  buildOptions,
  confidenceTone,
  errorNotice,
  formatSar,
  monthLabel,
  parseInsights,
  parseOptions,
  salaryBars,
  skillBars,
  statusMessage,
} from "../src/features/company/services/hiring-insights.logic.ts"

const row = (key: string, label: string, v: number, ws: number, median: number | null) => ({ key, label, vacancies: v, withSalary: ws, median, low: median === null ? null : median - 1000, high: median === null ? null : median + 1000 })
const payload = (over: Record<string, unknown> = {}) => ({
  type: "hiring_insights", action: "insights", status: "ok", message: "11 matching vacancies", generatedAt: "2026-11-24",
  filters: { role: "Software Engineer", location: "Saudi Arabia", industry: "", experience: "any", experienceLabel: "Any experience" },
  matchingVacancies: 11, lowSample: false, unstatedExperienceExcluded: 0,
  cards: [{ key: "salary", label: "Median advertised salary", value: 7000, unit: "SAR/month", sample: 9, detail: "7,000–8,000" }],
  salary: { currency: "SAR", period: "monthly", withSalary: 9, matching: 11, advertised: { n: 9, low: 7000, median: 7000, high: 8000, observedMin: 4000, observedMax: 20000, newestDays: 5, medianAgeDays: 45, mix: { "same role": 4, "related technology roles": 5 } },
    byLocation: [row("riyadh", "Riyadh", 7, 5, 7000), row("dammam", "Dammam", 1, 1, null)], byExperience: [row("entry", "Entry", 6, 5, 7000)] },
  benchmarks: { records: [{ role: "Software Engineer", location: "Riyadh", industry: "Tech", low: 9000, high: 14000, median: 11000, experience: "2–6", match: "same role", source: "GASTAT Labour Survey", provider: "GASTAT", url: "https://data.gov.sa/", license: "OGDL", published: "2026-Q1", ageDays: 237, methodology: "survey", status: "verified_official", demandLevel: "High", talentAvailability: "Scarce", hiringCompetition: "High" }], skipped: [{ record: "x", reason: "demo data" }], note: "as stated" },
  skills: { vacanciesConsidered: 11, withSkills: 10, message: "", supplyNote: "shown at 5+", top: [{ skill: "Python", vacancies: 6, sharePercent: 60, candidates: 6 }, { skill: "Java", vacancies: 3, sharePercent: 30, candidates: null }] },
  trends: { postingsByMonth: [{ month: "2026-11", matching: 4, allVacancies: 9 }, { month: "bad", matching: 1, allVacancies: 1 }], last90Days: 8, previous90Days: 2, competition: { vacancies: 11, medianApplications: 2, totalApplications: 22 }, workplace: { remote: 0, hybrid: 0, onsite: 11 }, jobTypes: [{ type: "Full-time", count: 11 }], note: "No forecasts", newestPostingDays: 5 },
  confidence: { level: 2, label: "Moderate", reasons: ["9 comparable records used"], note: "never high" }, freshness: { newestVacancyDays: 5, stale: false },
  sources: [{ id: "faeda_vacancies", name: "FAEDA vacancies", type: "t", approved: true, records: 12, newestDays: 5, oldestDays: 200, usedFor: "salary", matchingRecords: 11, note: "" }, { id: "benchmark:g", name: "GASTAT", type: "t", approved: true, records: 1, published: "2026-Q1", url: "javascript:alert(1)" }],
  limitations: ["not an offer"], disclaimer: "Not forecasts.", howCalculated: ["step"], ...over,
})

test("requests", () => {
  assert.equal(INSIGHTS_FEATURE, "hiring_insights")
  assert.deepEqual(JSON.parse(buildOptions()), { action: "options" })
  assert.deepEqual(JSON.parse(buildInsights({ role: "  Software   Engineer ", location: "Saudi Arabia", industry: "", experience: "mid" })), { action: "insights", role: "Software Engineer", location: "Saudi Arabia", industry: "", experience: "mid" })
  assert.equal(JSON.parse(buildInsights({ role: "x", location: "", industry: "", experience: "bogus" as never })).experience, "any")
  assert.throws(() => buildInsights({ role: "   ", location: "", industry: "", experience: "any" }))
})

test("parses a complete response", () => {
  const d = parseInsights(payload())!
  assert.equal(d.status, "ok")
  assert.deepEqual([d.matchingVacancies, d.salary!.advertised!.median, d.salary!.advertised!.n], [11, 7000, 9])
  assert.deepEqual(d.salary!.advertised!.mix, [{ label: "same role", count: 4 }, { label: "related technology roles", count: 5 }])
  assert.equal(d.benchmarks.records[0].source, "GASTAT Labour Survey")
  assert.equal(d.skills!.top[1].candidates, null)
  assert.equal(d.trends!.postingsByMonth.length, 1)
  assert.equal(d.confidence!.level, 2)
  assert.equal(d.cards[0].value, 7000)
})

test("unsafe urls are dropped and numbers clamped", () => {
  const d = parseInsights(payload({ confidence: { level: 9, label: "x", reasons: [], note: "" }, skills: { vacanciesConsidered: 1, withSkills: 1, message: "", supplyNote: "", top: [{ skill: "A", vacancies: -5, sharePercent: 900, candidates: -1 }] } }))!
  assert.equal(d.sources[1].url, "")
  assert.equal(d.confidence!.level, 3)
  assert.deepEqual([d.skills!.top[0].vacancies, d.skills!.top[0].sharePercent, d.skills!.top[0].candidates], [0, 100, 0])
})

test("non-ok statuses carry no figures", () => {
  for (const s of ["no_data", "unsupported_location", "invalid_request", "error"]) {
    const d = parseInsights(payload({ status: s }))!
    assert.deepEqual([d.status, d.salary, d.skills, d.trends, d.cards.length], [s, null, null, null, 0])
  }
})

test("rejects malformed payloads", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "market_value" }, payload({ status: "weird" }), { ...payload(), action: "options" }]) assert.equal(parseInsights(bad), null)
})

test("the server's bare invalid-request and error replies are understood", () => {
  for (const status of ["invalid_request", "error"]) {
    const d = parseInsights({ type: "hiring_insights", status, disclaimer: "x" })!
    assert.deepEqual([d.status, d.salary, d.cards.length], [status, null, 0])
  }
  assert.equal(parseInsights({ type: "hiring_insights", status: "ok" }), null)          // an ok reply without an action is still rejected
  assert.equal(parseInsights({ type: "hiring_insights", status: "no_data" }), null)
})

test("only whitelisted fields survive", () => {
  const d = parseInsights(payload({ secret: "SECRET", candidates: [{ email: "a@b.test" }] }))!
  assert.ok(!JSON.stringify(d).includes("SECRET"))
  assert.ok(!JSON.stringify(d).includes("a@b.test"))
})

test("options", () => {
  const o = parseOptions({ type: "hiring_insights", action: "options", status: "ok", roles: ["A", 5], industries: ["I"], cities: [{ key: "riyadh", label: "Riyadh" }, { key: "" }], experience: [{ key: "any", label: "Any" }, { key: "bad", label: "x" }], vacanciesAnalysed: 13 })!
  assert.deepEqual([o.roles, o.cities.length, o.experience.length, o.vacanciesAnalysed], [["A"], 1, 1, 13])
  assert.equal(parseOptions({ type: "hiring_insights", action: "options", status: "error" }), null)
})

test("chart data keeps thin rows out of the bars and says why", () => {
  const { bars, insufficient } = salaryBars(payload().salary.byLocation as never)
  assert.deepEqual(bars.map((b) => [b.name, b.value, b.n]), [["Riyadh (n=5)", 7000, 5]])
  assert.deepEqual(insufficient.map((r) => r.key), ["dammam"])
  assert.deepEqual(skillBars([{ skill: "Python", vacancies: 6, sharePercent: 60, candidates: 6 }]), [{ name: "Python", value: 60, n: 6 }])
})

test("labels and formatting", () => {
  assert.equal(formatSar(7000), "7,000")
  assert.equal(formatSar(null), "—")
  assert.equal(monthLabel("2026-11", false), "Nov 26")
  assert.equal(monthLabel("nope", false), "nope")
  assert.equal(ageLabel(0, false), "today")
  assert.equal(ageLabel(1, false), "1 day ago")
  assert.equal(ageLabel(237, false), "8 months ago")
  assert.equal(ageLabel(null, false), "unknown")
  assert.match(ageLabel(10, true), /[؀-ۿ]/)
  assert.deepEqual([0, 1, 2, 3].map(confidenceTone), ["none", "low", "mid", "good"])
})

test("messages are honest and bilingual", () => {
  for (const s of ["no_data", "unsupported_location", "invalid_request", "error"] as const) {
    assert.ok(statusMessage(s, false).length > 0)
    assert.match(statusMessage(s, true), /[؀-ۿ]/)
  }
  assert.equal(statusMessage("ok", false), "")
  assert.match(statusMessage("no_data", false), /not show guessed/)
  for (const c of ["auth_required", "forbidden", "rate_limited", "ai_disabled", "x", undefined]) {
    assert.ok(errorNotice(c, false).length > 0)
    assert.match(errorNotice(c, true), /[؀-ۿ]/)
  }
})
