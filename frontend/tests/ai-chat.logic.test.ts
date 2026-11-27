/**
 * Frontend unit tests for the FAEDA AI chat logic (request/response handling).
 * Run: npm test   (uses Node's built-in test runner with native TypeScript support)
 *
 * The network layer is replaced by a mock `run` function; no backend or API key is used.
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  buildHistory,
  describeChatError,
  requestCareerReply,
  withSessionRefresh,
  CAREER_FEATURE,
  MAX_HISTORY_MESSAGES,
} from "../src/features/ai-chat/services/ai-chat.logic.ts"

const msg = (id: string, sender: "user" | "bot", text: string) => ({
  id,
  sender,
  text,
  timestamp: "10:00",
})

const LOGIN = "/auth/login"
const CODES = [
  "auth_required", "forbidden", "ai_disabled", "ai_not_configured", "invalid_request",
  "ai_busy", "ai_timeout", "ai_refused", "network_error", "rate_limited", "ai_provider_error",
]

// ---------------------------------------------------------------- history
test("history keeps only real user turns and live AI replies", () => {
  const history = buildHistory([
    msg("welcome-msg", "bot", "Hello! I am FAEDA AI"),
    msg("user-1", "user", "How do I apply?"),
    msg("bot-2", "bot", "Open Explore Jobs."),
    msg("err-3", "bot", "Sorry, there was an issue"),
    msg("user-4", "user", "And then?"),
  ])
  assert.deepEqual(history, [
    { role: "user", content: "How do I apply?" },
    { role: "assistant", content: "Open Explore Jobs." },
    { role: "user", content: "And then?" },
  ])
})

test("history is bounded to the most recent messages", () => {
  const many = Array.from({ length: 40 }, (_, i) =>
    msg(i % 2 === 0 ? `user-${i}` : `bot-${i}`, i % 2 === 0 ? "user" : "bot", `m${i}`)
  )
  const history = buildHistory(many)
  assert.equal(history.length, MAX_HISTORY_MESSAGES)
  assert.equal(history.at(-1)?.content, "m39")
  assert.equal(history[0].content, "m30")
  assert.equal(buildHistory(many, 3).length, 3)
})

// ---------------------------------------------------------------- request / response
test("request goes to the career_assistant feature with trimmed text, history and language", async () => {
  const calls: unknown[][] = []
  const run = async (...args: unknown[]) => {
    calls.push(args)
    return { reply: "Live model answer" }
  }
  const out = await requestCareerReply(
    run as never,
    "  Help me prepare  ",
    [msg("welcome-msg", "bot", "hi"), msg("user-1", "user", "Q1"), msg("bot-2", "bot", "A1")],
    "ar"
  )
  assert.deepEqual(out, { reply: "Live model answer", recommendations: null })
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], CAREER_FEATURE)
  assert.equal(calls[0][1], "Help me prepare")
  assert.deepEqual(calls[0][2], {
    history: [{ role: "user", content: "Q1" }, { role: "assistant", content: "A1" }],
    language: "ar",
    replyLanguage: "auto",
  })
})

test("empty message is rejected before any request", async () => {
  let called = false
  const run = async () => {
    called = true
    return { reply: "x" }
  }
  await assert.rejects(() => requestCareerReply(run, "   ", [], "en"))
  assert.equal(called, false)
})

test("an empty or malformed AI reply is an error, never shown as an answer", async () => {
  for (const bad of [{ reply: "" }, { reply: "   " }, {}, null]) {
    await assert.rejects(
      () => requestCareerReply((async () => bad) as never, "hi", [], "en"),
      (e: { code?: string }) => e.code === "ai_error"
    )
  }
})

test("provider/backend errors propagate to the caller unchanged", async () => {
  const boom = Object.assign(new Error("x"), { code: "rate_limited", retryAfterSeconds: 12 })
  await assert.rejects(() => requestCareerReply((async () => { throw boom }) as never, "hi", [], "en"), boom)
})

// ---------------------------------------------------------------- error notices
test("every known error code has a localized notice in Arabic, English and Hindi", () => {
  for (const code of CODES) {
    const texts = (["ar", "en", "hi"] as const).map((l) => describeChatError({ code }, l, LOGIN).text)
    for (const t of texts) assert.ok(t && t.length > 10, `${code} missing text`)
    assert.equal(new Set(texts).size, 3, `${code} should differ per language`)
  }
})

test("sign-in error offers a login quick link; others do not", () => {
  const auth = describeChatError({ code: "auth_required" }, "en", LOGIN)
  assert.equal(auth.quickLinks?.[0].url, LOGIN)
  assert.equal(auth.quickLinks?.[0].label_en, "Sign in")
  for (const code of CODES.filter((c) => c !== "auth_required")) {
    assert.equal(describeChatError({ code }, "en", LOGIN).quickLinks, undefined, code)
  }
})

test("rate-limit notice includes the wait time and handles a missing value", () => {
  assert.match(describeChatError({ code: "rate_limited", retryAfterSeconds: 12.2 }, "en", LOGIN).text, /13 seconds/)
  assert.match(describeChatError({ code: "rate_limited", retryAfterSeconds: 7 }, "ar", LOGIN).text, /7/)
  assert.doesNotMatch(describeChatError({ code: "rate_limited" }, "en", LOGIN).text, /\d/)
})

test("admin-disabled and unsupported-role notices are distinct and clear", () => {
  assert.match(describeChatError({ code: "ai_disabled" }, "en", LOGIN).text, /turned off/i)
  assert.match(describeChatError({ code: "forbidden" }, "en", LOGIN).text, /candidate and company/i)
})

test("unknown or non-object errors fall back to a generic notice, not an AI-style answer", () => {
  for (const err of [new Error("boom"), undefined, null, "str", { code: 5 }, { code: "weird" }]) {
    const out = describeChatError(err, "en", LOGIN)
    assert.match(out.text, /Sorry, there was an issue/)
    assert.equal(out.quickLinks, undefined)
  }
})

// ---------------------------------------------------------------- session refresh
const authError = () => Object.assign(new Error("x"), { code: "auth_required" })

test("auth_required triggers one session re-check and one retry when still signed in", async () => {
  let calls = 0
  let refreshed = 0
  const out = await withSessionRefresh(
    async () => {
      calls += 1
      if (calls === 1) throw authError()
      return "ok"
    },
    async () => {
      refreshed += 1
      return true
    }
  )
  assert.equal(out, "ok")
  assert.equal(calls, 2)
  assert.equal(refreshed, 1)
})

test("no retry when the session re-check says the user is signed out", async () => {
  let calls = 0
  await assert.rejects(
    () => withSessionRefresh(async () => { calls += 1; throw authError() }, async () => false),
    (e: { code?: string }) => e.code === "auth_required"
  )
  assert.equal(calls, 1)
})

test("a second auth_required after the retry is surfaced, not looped", async () => {
  let calls = 0
  await assert.rejects(() => withSessionRefresh(async () => { calls += 1; throw authError() }, async () => true))
  assert.equal(calls, 2)
})

test("other errors are never retried and never trigger a session re-check", async () => {
  let refreshed = 0
  const boom = Object.assign(new Error("x"), { code: "ai_timeout" })
  await assert.rejects(() => withSessionRefresh(async () => { throw boom }, async () => { refreshed += 1; return true }), boom)
  assert.equal(refreshed, 0)
})

// ---------------------------------------------------------------- role-aware UI + persistence
import {
  chatRoleFor,
  quickPromptsFor,
  greetingFor,
  conversationStorageKey,
  parseStoredConversation,
  serializeConversation,
  isRetryableCode,
  ROLE_QUICK_PROMPTS,
  MAX_STORED_MESSAGES,
} from "../src/features/ai-chat/services/ai-chat.logic.ts"

test("role detection: only signed-in candidates and companies get a personal assistant", () => {
  assert.equal(chatRoleFor("candidate", true), "candidate")
  assert.equal(chatRoleFor("company", true), "company")
  assert.equal(chatRoleFor("university", true), "guest")
  assert.equal(chatRoleFor("admin", true), "guest")
  assert.equal(chatRoleFor("candidate", false), "guest")
})

test("quick actions differ per role and exist in every language", () => {
  const cand = quickPromptsFor("candidate", "en").map((p) => p.text)
  const comp = quickPromptsFor("company", "en").map((p) => p.text)
  assert.ok(cand.includes("Which open jobs fit my profile?"))
  assert.ok(comp.includes("Summarise my jobs and applicants"))
  assert.equal(cand.some((t) => comp.includes(t)), false)
  for (const role of ["candidate", "company", "guest"] as const) {
    for (const p of ROLE_QUICK_PROMPTS[role]) {
      for (const l of ["ar", "en", "hi"] as const) assert.ok(p[l] && p[l].length > 5, `${role}/${p.id}/${l}`)
    }
    assert.notEqual(greetingFor(role, "ar"), greetingFor(role, "en"))
  }
})

test("conversation storage is per account and never for guests", () => {
  assert.equal(conversationStorageKey("candidate", "7"), "faeda-ai-chat:candidate:7")
  assert.notEqual(conversationStorageKey("candidate", "7"), conversationStorageKey("company", "7"))
  assert.equal(conversationStorageKey("guest", "7"), null)
  assert.equal(conversationStorageKey("candidate", undefined), null)
})

test("stored conversations round-trip, drop the greeting and reject malformed data", () => {
  const convo = [
    msg("welcome-msg", "bot", "hi"),
    msg("user-1", "user", "Q"),
    msg("bot-2", "bot", "A"),
  ]
  const restored = parseStoredConversation(serializeConversation(convo))
  assert.deepEqual(restored.map((m) => m.id), ["user-1", "bot-2"])
  for (const bad of [null, "", "not json", "{}", '[{"id":1}]', '[{"id":"x","sender":"hacker","text":"t","timestamp":"1"}]']) {
    assert.deepEqual(parseStoredConversation(bad), [], String(bad))
  }
  const many = Array.from({ length: 80 }, (_, i) => msg(`user-${i}`, "user", `m${i}`))
  assert.equal(parseStoredConversation(JSON.stringify(many)).length, MAX_STORED_MESSAGES)
})

test("a failed user turn is not sent back to the model as history", () => {
  const history = buildHistory([
    { ...msg("user-1", "user", "lost question"), status: "error" as const },
    msg("err-2", "bot", "notice"),
    msg("user-3", "user", "new question"),
  ])
  assert.deepEqual(history, [{ role: "user", content: "new question" }])
})

test("retry is offered for transient failures only", () => {
  for (const c of ["ai_timeout", "ai_busy", "network_error", "ai_provider_error", "rate_limited"]) assert.equal(isRetryableCode(c), true, c)
  for (const c of ["auth_required", "forbidden", "ai_disabled", "invalid_request"]) assert.equal(isRetryableCode(c), false, c)
})

// ---------------------------------------------------------------- AI language switcher
import {
  parseReplyPref,
  widgetLang,
  isRtlLang,
  textDirection,
  REPLY_PREF_LABELS,
  REPLY_PREF_STORAGE_KEY,
} from "../src/features/ai-chat/services/ai-chat.logic.ts"

test("reply preference parsing accepts only auto / ar / en", () => {
  assert.equal(parseReplyPref("ar"), "ar")
  assert.equal(parseReplyPref("en"), "en")
  for (const bad of [null, undefined, "", "hi", "AR", "fr", 1, {}]) assert.equal(parseReplyPref(bad), "auto", String(bad))
  assert.equal(REPLY_PREF_STORAGE_KEY, "faeda-ai-reply-language")
})

test("the chat window follows the app language in auto mode and the switcher otherwise", () => {
  assert.equal(widgetLang("auto", "ar"), "ar")
  assert.equal(widgetLang("auto", "hi"), "hi")
  assert.equal(widgetLang("en", "ar"), "en")
  assert.equal(widgetLang("ar", "en"), "ar")
})

test("only Arabic lays the window out right-to-left", () => {
  assert.equal(isRtlLang("ar"), true)
  assert.equal(isRtlLang("en"), false)
  assert.equal(isRtlLang("hi"), false)
})

test("message direction follows the script of the text", () => {
  assert.equal(textDirection("أبحث عن وظيفة مهندس برمجيات في الرياض"), "rtl")
  assert.equal(textDirection("Find software engineering jobs in Riyadh."), "ltr")
  assert.equal(textDirection("أبحث عن وظيفة Python developer في جدة"), "rtl")
  assert.equal(textDirection("123"), "ltr")
})

test("the two required test queries are offered in both languages and switcher labels exist", () => {
  const prompts = ROLE_QUICK_PROMPTS.candidate.find((p) => p.id === "search-se-riyadh")
  assert.equal(prompts?.en, "Find software engineering jobs in Riyadh.")
  assert.equal(prompts?.ar, "أبحث عن وظيفة مهندس برمجيات في الرياض")
  for (const k of ["auto", "ar", "en"] as const) for (const l of ["ar", "en", "hi"] as const) assert.ok(REPLY_PREF_LABELS[k][l], `${k}/${l}`)
})

test("the reply language is passed to the AI request", async () => {
  const calls: unknown[][] = []
  const run = async (...args: unknown[]) => {
    calls.push(args)
    return { reply: "ok" }
  }
  await requestCareerReply(run as never, "hello", [], "en", "ar")
  assert.equal((calls[0][2] as { replyLanguage?: string }).replyLanguage, "ar")
  await requestCareerReply(run as never, "hello", [], "en")
  assert.equal((calls[1][2] as { replyLanguage?: string }).replyLanguage, "auto")
})

test("switching language keeps the conversation history", () => {
  const convo = [msg("user-1", "user", "Find software engineering jobs in Riyadh."), msg("bot-2", "bot", "1. Software Engineer - /jobs/1")]
  const history = buildHistory(convo)
  assert.deepEqual(history.map((h) => h.role), ["user", "assistant"])
  // the same history is sent whatever language the next message is in
  assert.deepEqual(buildHistory([...convo, msg("user-3", "user", "ما راتب الوظيفة الأولى؟")]).at(-1), { role: "user", content: "ما راتب الوظيفة الأولى؟" })
})

// ---------------------------------------------------------------- job recommendation cards
import { parseRecommendations, matchLevel, GAP_LABELS } from "../src/features/ai-chat/services/ai-chat.logic.ts"

const goodJob = {
  jobId: 12, title: "Python Flask Developer", company: "Acme Tech", town: "Riyadh", jobType: "Full-time", workplace: "Office",
  experienceRequired: "0-2 years", salary: "9000-14000 SAR", postedAt: "2026-11-01T10:00:00", personalised: true, score: 98,
  matchedSkills: ["Python", "Flask", "SQL"], missingSkills: [], reasons: ["Matches 3 of your skills: Python, Flask, SQL"], cautions: [],
}
const goodPayload = {
  type: "job_recommendations", status: "ok", intro: "I found 1 open job", gaps: [],
  profile: { skills: ["Python", "Flask", "SQL", "React"], experience: "1 year", location: "Riyadh", field: "Software Development" },
  recommendations: [goodJob],
}

test("a well-formed recommendation payload is parsed into cards", () => {
  const r = parseRecommendations(goodPayload)
  assert.ok(r)
  assert.equal(r?.status, "ok")
  assert.equal(r?.intro, "I found 1 open job")
  assert.equal(r?.recommendations[0].jobId, 12)
  assert.deepEqual(r?.recommendations[0].matchedSkills, ["Python", "Flask", "SQL"])
  assert.deepEqual(r?.profile?.skills, ["Python", "Flask", "SQL", "React"])
})

test("malformed payloads never produce cards", () => {
  for (const bad of [null, undefined, "x", 5, [], {}, { type: "other", status: "ok", recommendations: [goodJob] },
    { type: "job_recommendations", status: "weird", recommendations: [goodJob] }]) {
    assert.equal(parseRecommendations(bad), null, JSON.stringify(bad))
  }
})

test("jobs without a real id or a title are dropped, and values are clamped", () => {
  const r = parseRecommendations({
    ...goodPayload,
    recommendations: [
      { ...goodJob, jobId: 0 }, { ...goodJob, jobId: "7" }, { ...goodJob, jobId: 1.5 }, { ...goodJob, title: "" },
      { ...goodJob, jobId: 5, score: 250, matchedSkills: ["A", 3, null] },
      null, "job",
    ],
  })
  assert.deepEqual(r?.recommendations.map((j) => j.jobId), [5])
  assert.equal(r?.recommendations[0].score, 100)
  assert.deepEqual(r?.recommendations[0].matchedSkills, ["A"])
})

test("an incomplete-profile payload keeps its gaps and the unpersonalised latest jobs", () => {
  const r = parseRecommendations({
    type: "job_recommendations", status: "profile_incomplete", intro: "Please add your skills", gaps: ["skills", "bogus", "location"],
    profile: { skills: [], experience: "", location: "", field: "" },
    recommendations: [{ ...goodJob, personalised: false, score: null, matchedSkills: [], reasons: [] }],
  })
  assert.equal(r?.status, "profile_incomplete")
  assert.deepEqual(r?.gaps, ["skills", "location"])
  assert.equal(r?.recommendations[0].personalised, false)
  assert.equal(r?.recommendations[0].score, null)
})

test("at most 12 cards are kept", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ ...goodJob, jobId: i + 1 }))
  assert.equal(parseRecommendations({ ...goodPayload, recommendations: many })?.recommendations.length, 12)
})

test("match levels and gap labels", () => {
  assert.equal(matchLevel(96), "strong")
  assert.equal(matchLevel(80), "strong")
  assert.equal(matchLevel(65), "good")
  assert.equal(matchLevel(45), "partial")
  assert.equal(matchLevel(10), "low")
  assert.equal(matchLevel(null), "none")
  for (const g of ["skills", "experience", "location", "field"]) for (const l of ["ar", "en", "hi"] as const) assert.ok(GAP_LABELS[g][l], `${g}/${l}`)
})

test("the recommendation payload is returned with the reply and the full text stays in the history", async () => {
  const run = async () => ({ reply: "I found 1 open job (..)" + String.fromCharCode(10) + "1. Python Flask Developer - /jobs/12", data: goodPayload })
  const out = await requestCareerReply(run as never, "Recommend jobs for me", [], "en")
  assert.equal(out.recommendations?.recommendations[0].jobId, 12)
  const none = await requestCareerReply((async () => ({ reply: "plain" })) as never, "hi", [], "en")
  assert.equal(none.recommendations, null)
  // the stored message keeps the full text for history even though it displays only the intro
  const stored = [
    msg("user-1", "user", "Recommend jobs for me"),
    { ...msg("bot-2", "bot", out.reply), displayText: out.recommendations?.intro, recommendations: out.recommendations ?? undefined },
  ]
  assert.deepEqual(buildHistory(stored).at(-1), { role: "assistant", content: out.reply })
})
