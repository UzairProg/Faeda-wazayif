/**
 * Unit tests for the genuine-credential helpers used by the auth store, the Axios
 * interceptor and the polling hooks. Run: npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import {
  COOKIE_SESSION_TOKEN,
  isFakeToken,
  isBearerToken,
  isGenuineSessionToken,
  isUnauthorizedError,
  retryUnlessUnauthorized,
  pollIntervalUnlessUnauthorized,
} from "../src/lib/auth-token.ts"

// Shaped like the real itsdangerous token the backend returns from /login
const SIGNED = ".eJyrVspMUbIy1FEqLU4tikdmF5cUZealg4WUEktLMuKTDZV0lFJzEzNzgCLJiXkpDmmJqSmJeiWpxSVAmaL8nFSoRGZKYkmqUi0AeI0.awFtgg.abc_DEF-123"

test("demo, offline and empty tokens are fake", () => {
  for (const t of ["demo-company-token", "demo-candidate-token", "demo-admin-token", "demo-token",
    "offline-demo-session-token", "DEMO-Company-Token", "", "  ", "null", "undefined", null, undefined, 42]) {
    assert.equal(isFakeToken(t), true, String(t))
    assert.equal(isBearerToken(t), false, String(t))
    assert.equal(isGenuineSessionToken(t), false, String(t))
  }
})

test("a signed backend token is genuine and sendable as Bearer", () => {
  assert.equal(isFakeToken(SIGNED), false)
  assert.equal(isBearerToken(SIGNED), true)
  assert.equal(isGenuineSessionToken(SIGNED), true)
})

test("a signed token that merely contains the letters 'demo' is not mistaken for a demo token", () => {
  const t = ".eJyrdemoVspMUbIy1FEq.awFt.demo-xyz"
  assert.equal(isFakeToken(t), false)
  assert.equal(isBearerToken(t), true)
})

test("the cookie-session marker is a genuine session but is never sent as a Bearer header", () => {
  assert.equal(isGenuineSessionToken(COOKIE_SESSION_TOKEN), true)
  assert.equal(isBearerToken(COOKIE_SESSION_TOKEN), false)
})

test("401 and 403 are unauthorized; other errors are not", () => {
  assert.equal(isUnauthorizedError({ response: { status: 401 } }), true)
  assert.equal(isUnauthorizedError({ response: { status: 403 } }), true)
  assert.equal(isUnauthorizedError({ response: { status: 500 } }), false)
  assert.equal(isUnauthorizedError(new Error("network")), false)
  assert.equal(isUnauthorizedError(null), false)
})

test("unauthorized requests are never retried; others at most twice", () => {
  const unauthorized = { response: { status: 401 } }
  assert.equal(retryUnlessUnauthorized(0, unauthorized), false)
  const serverError = { response: { status: 500 } }
  assert.equal(retryUnlessUnauthorized(0, serverError), true)
  assert.equal(retryUnlessUnauthorized(1, serverError), true)
  assert.equal(retryUnlessUnauthorized(2, serverError), false)
})

test("polling stops after a 401 and continues after other errors or no error", () => {
  assert.equal(pollIntervalUnlessUnauthorized({ response: { status: 401 } }, 10000), false)
  assert.equal(pollIntervalUnlessUnauthorized({ response: { status: 500 } }, 10000), 10000)
  assert.equal(pollIntervalUnlessUnauthorized(null, 10000), 10000)
})
