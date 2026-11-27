/**
 * Unit tests for the Smart Search helpers. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  EXAMPLES,
  MAX_QUERY_CHARS,
  SMART_SEARCH_FEATURE,
  chipTone,
  cleanQuery,
  emptyMessage,
  errorNotice,
  parseSmartSearch,
  resultCountText,
} from "../src/features/ai/services/smart-search.logic.ts"

const job = (over: Record<string, unknown> = {}) => ({ id: "12", title: "Data Analyst", company: { id: "1", name: "Acme" }, ...over })
const talent = (over: Record<string, unknown> = {}) => ({ id: 7, name: "Layla", skills: ["Python"], ...over })
const payload = (over: Record<string, unknown> = {}) => ({
  type: "smart_search",
  target: "jobs",
  status: "ok",
  filters: [{ key: "role", label: "job title / field", value: "Data Analyst" }, { key: "arrangement", label: "work arrangement", value: "Remote" }],
  items: [job()],
  total: 1,
  relaxed: [],
  ...over,
})

test("feature name matches the backend", () => assert.equal(SMART_SEARCH_FEATURE, "smart_search"))

test("cleanQuery trims, collapses, strips control characters and caps the length", () => {
  assert.equal(cleanQuery("  find   python \n jobs\u0000 "), "find python jobs")
  assert.equal(cleanQuery("   "), "")
  assert.equal(cleanQuery("a".repeat(1000)).length, MAX_QUERY_CHARS)
})

test("parses job results", () => {
  const r = parseSmartSearch(payload())
  assert.ok(r)
  assert.equal(r.target, "jobs")
  assert.equal(r.items.length, 1)
  assert.deepEqual(r.filters.map((f) => f.value), ["Data Analyst", "Remote"])
})

test("parses candidate results", () => {
  const r = parseSmartSearch(payload({ target: "candidates", items: [talent()] }))
  assert.ok(r)
  assert.equal(r.target, "candidates")
  assert.equal(r.items.length, 1)
})

test("rejects payloads that are not smart-search results", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "job_recommendations", status: "ok" }, payload({ status: "weird" })]) {
    assert.equal(parseSmartSearch(bad), null)
  }
})

test("malformed items are dropped, never rendered half-empty", () => {
  const r = parseSmartSearch(payload({ items: [job(), { id: "1" }, { title: "No id", company: {} }, null, job({ company: null }), job({ id: 3 })] }))
  assert.ok(r)
  assert.deepEqual(r.items.map((i) => (i as { id: unknown }).id), ["12", 3])
  const c = parseSmartSearch(payload({ target: "candidates", items: [talent(), { id: 1 }, talent({ name: "" })] }))
  assert.ok(c)
  assert.equal(c.items.length, 1)
})

test("non-ok statuses never carry items", () => {
  const r = parseSmartSearch(payload({ status: "no_results", total: 4, items: [job()], relaxed: [{ drop: "experience", label: "experience", count: 3 }, { drop: 1 }] }))
  assert.ok(r)
  assert.deepEqual(r.items, [])
  assert.equal(r.total, 0)
  assert.deepEqual(r.relaxed, [{ drop: "experience", label: "experience", count: 3 }])
})

test("empty and error messages are shown in both languages and use the real counts", () => {
  const r = parseSmartSearch(payload({ status: "no_results", relaxed: [{ drop: "experience", label: "experience", count: 3 }] }))
  assert.ok(r)
  assert.match(emptyMessage(r, false), /No jobs match/)
  assert.match(emptyMessage(r, false), /without “experience”: 3/)
  assert.match(emptyMessage(r, true), /[؀-ۿ]/)
  for (const s of ["needs_more_detail", "not_allowed", "error"] as const) {
    const x = parseSmartSearch(payload({ status: s }))
    assert.ok(x)
    assert.ok(emptyMessage(x, false).length > 0)
    assert.match(emptyMessage(x, true), /[؀-ۿ]/)
  }
  assert.equal(emptyMessage(parseSmartSearch(payload())!, false), "")
  for (const code of ["auth_required", "forbidden", "rate_limited", "ai_disabled", "x", undefined]) {
    assert.ok(errorNotice(code, false).length > 0)
    assert.match(errorNotice(code, true), /[؀-ۿ]/)
  }
})

test("chip tones and examples", () => {
  assert.deepEqual(["role", "skills", "city", "arrangement", "employment", "experience"].map(chipTone), ["role", "skills", "place", "work", "work", "exp"])
  assert.equal(EXAMPLES.jobs.en.length, 2)
  assert.match(EXAMPLES.jobs.ar[0], /[؀-ۿ]/)
})

test("result count grammar", () => {
  assert.deepEqual([1, 2, 5, 12].map((n) => resultCountText(n, true)), ["نتيجة واحدة", "نتيجتان", "5 نتائج", "12 نتيجة"])
  assert.deepEqual([1, 3].map((n) => resultCountText(n, false)), ["1 result", "3 results"])
})
