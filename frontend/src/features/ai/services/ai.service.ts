/**
 * features/ai/services/ai.service.ts
 *
 * Reusable client for the FAEDA AI gateway. Every AI feature (career assistant,
 * profile optimizer, ...) calls `aiService.run("<feature>", ...)`.
 * Uses the shared Axios client, so Bearer auth and credentials are injected
 * automatically. No API keys exist (or are needed) in the frontend.
 */
import axios from "axios"
import { apiClient } from "@/lib/api-client"
import { API_CONFIG } from "@/config/api"
import type {
  AiErrorCode,
  AiHistoryMessage,
  AiLanguage,
  AiRunResponse,
  AiStatus,
} from "../types/ai.types"

/** Claude replies can take longer than the 10s default used for normal API calls. */
const AI_TIMEOUT_MS = 90_000

export class AiApiError extends Error {
  readonly code: AiErrorCode
  readonly status: number | null
  readonly retryAfterSeconds: number | null

  constructor(
    message: string,
    code: AiErrorCode,
    status: number | null,
    retryAfterSeconds: number | null = null
  ) {
    super(message)
    this.name = "AiApiError"
    this.code = code
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }

  /** True when waiting and retrying the same request may succeed. */
  get isRetryable(): boolean {
    return ["rate_limited", "ai_busy", "ai_timeout", "ai_provider_error", "network_error"].includes(
      this.code
    )
  }
}

/** Convert any thrown value into an AiApiError, using the backend's bilingual message. */
export function toAiApiError(error: unknown, language: AiLanguage = "en"): AiApiError {
  if (error instanceof AiApiError) return error
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { error?: AiErrorCode; message?: string; message_en?: string; retry_after_seconds?: number }
      | undefined
    if (error.response && data?.error) {
      const text = language === "ar" ? data.message : data.message_en ?? data.message
      return new AiApiError(
        text ?? "AI request failed",
        data.error,
        error.response.status,
        data.retry_after_seconds ?? null
      )
    }
    if (!error.response) {
      return new AiApiError("Could not reach the server.", "network_error", null)
    }
    return new AiApiError("AI request failed", "ai_error", error.response.status)
  }
  return new AiApiError("AI request failed", "ai_error", null)
}

class AiService {
  /** Features this user may use, plus quota limits. Requires a signed-in account. */
  async getStatus(language: AiLanguage = "en"): Promise<AiStatus> {
    try {
      const { data } = await apiClient.get<AiStatus & { success: boolean }>(
        API_CONFIG.ENDPOINTS.AI.STATUS,
        { params: { language }, timeout: AI_TIMEOUT_MS }
      )
      return data
    } catch (error) {
      throw toAiApiError(error, language)
    }
  }

  /** Run a registered backend AI feature. Identity is taken from the session, never from here. */
  async run(
    feature: string,
    message: string,
    options: { history?: AiHistoryMessage[]; language?: AiLanguage } = {}
  ): Promise<AiRunResponse> {
    const language = options.language ?? "en"
    try {
      const { data } = await apiClient.post<AiRunResponse & { success: boolean }>(
        API_CONFIG.ENDPOINTS.AI.RUN,
        { feature, message, history: options.history, language },
        { timeout: AI_TIMEOUT_MS }
      )
      return data
    } catch (error) {
      throw toAiApiError(error, language)
    }
  }
}

export const aiService = new AiService()
