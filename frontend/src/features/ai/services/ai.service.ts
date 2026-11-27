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
  AiReplyLanguage,
  AiRunResponse,
  AiStatus,
} from "../types/ai.types"

/** Local-model replies on a laptop can take well over the 10s default used for normal API calls. */
const AI_TIMEOUT_MS = 180_000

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

  /**
   * Analyse a resume (PDF or DOCX). The file is sent once, analysed in memory on the server and discarded:
   * nothing is saved and the candidate's stored CV and profile are never changed. Returns the raw analysis object.
   */
  async analyzeResume(
    file: File,
    options: { language?: AiLanguage; targetTitle?: string; targetDescription?: string; jobId?: number | null } = {}
  ): Promise<unknown> {
    const language = options.language ?? "en"
    const form = new FormData()
    form.append("file", file)
    form.append("language", language)
    if (options.targetTitle) form.append("target_title", options.targetTitle)
    if (options.targetDescription) form.append("target_description", options.targetDescription)
    if (options.jobId) form.append("job_id", String(options.jobId))
    try {
      const { data } = await apiClient.post<{ success: boolean; analysis: unknown }>(
        API_CONFIG.ENDPOINTS.AI.RESUME_ANALYZE,
        form,
        { timeout: 60_000, headers: { "Content-Type": "multipart/form-data" } }
      )
      return data.analysis
    } catch (error) {
      throw toAiApiError(error, language)
    }
  }

  /** Run a registered backend AI feature. Identity is taken from the session, never from here. */
  async run(
    feature: string,
    message: string,
    options: { history?: AiHistoryMessage[]; language?: AiLanguage; replyLanguage?: AiReplyLanguage } = {}
  ): Promise<AiRunResponse> {
    const language = options.language ?? "en"
    try {
      const { data } = await apiClient.post<AiRunResponse & { success: boolean }>(
        API_CONFIG.ENDPOINTS.AI.RUN,
        { feature, message, history: options.history, language, reply_language: options.replyLanguage ?? "auto" },
        { timeout: AI_TIMEOUT_MS }
      )
      return data
    } catch (error) {
      throw toAiApiError(error, language)
    }
  }
}

export const aiService = new AiService()
