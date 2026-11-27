/**
 * features/ai/types/ai.types.ts
 * Shared types for the FAEDA AI foundation (Claude via Flask /api/v1/ai/*).
 */

export type AiLanguage = "ar" | "en" | "hi"
/** Which language the AI must answer in: follow the user's message ("auto") or force one. */
export type AiReplyLanguage = "auto" | "ar" | "en"

export interface AiHistoryMessage {
  role: "user" | "assistant"
  content: string
}

export interface AiFeatureInfo {
  name: string
  description: string
}

export interface AiStatus {
  enabled: boolean
  configured: boolean
  role: string
  features: AiFeatureInfo[]
  limits: {
    per_minute: number
    per_day: number
    max_message_chars: number
  }
}

export interface AiRunRequest {
  feature: string
  message: string
  history?: AiHistoryMessage[]
  language?: AiLanguage
  replyLanguage?: AiReplyLanguage
}

export interface AiRunResponse {
  feature: string
  reply: string
  truncated: boolean
  usage: { input_tokens: number; output_tokens: number }
  /** Structured payload for the UI (for example job recommendation cards); validated by the consumer. */
  data?: unknown
}

/** Machine codes returned by the backend (see services/ai/errors.py). */
export type AiErrorCode =
  | "auth_required"
  | "forbidden"
  | "feature_not_found"
  | "invalid_request"
  | "rate_limited"
  | "ai_disabled"
  | "ai_not_configured"
  | "ai_busy"
  | "ai_timeout"
  | "ai_provider_error"
  | "ai_refused"
  | "ai_tool_loop_limit"
  | "ai_error"
  | "network_error"
