/**
 * features/ai-chat/types/ai-chat.types.ts
 *
 * Types for the FAEDA AI chat widget.
 */

/** One recommended job. Everything comes from the backend's real vacancy rows and matching engine. */
export interface RecommendedJob {
  jobId: number
  title: string
  company: string
  town: string
  jobType: string
  workplace: string
  experienceRequired: string
  salary: string
  postedAt: string | null
  /** false for the "latest jobs" shown when the profile is too empty to personalise. */
  personalised: boolean
  score: number | null
  matchedSkills: string[]
  missingSkills: string[]
  reasons: string[]
  cautions: string[]
}

export type RecommendationStatus = "ok" | "profile_partial" | "profile_incomplete" | "no_matches" | "no_profile"

export interface JobRecommendations {
  status: RecommendationStatus
  /** Short intro sentence (the full list is kept in the message text for conversation context). */
  intro: string
  profile: { skills: string[]; experience: string; location: string; field: string } | null
  /** Profile items that would improve the recommendations: skills | experience | location | field. */
  gaps: string[]
  recommendations: RecommendedJob[]
}

export interface AiChatMessage {
  id: string
  sender: "user" | "bot" | "system"
  text: string
  timestamp: string
  status?: "sending" | "sent" | "error"
  /** When set, shown instead of `text` (the full `text` is still what the model sees as history). */
  displayText?: string
  /** Job recommendation cards shown under the message. */
  recommendations?: JobRecommendations
  quickLinks?: Array<{
    label_ar: string
    label_en: string
    label_hi: string
    url: string
  }>
}

export interface QuickPrompt {
  id: string
  text_ar: string
  text_en: string
  text_hi: string
  category: "market-value" | "jobs" | "cv" | "teams" | "interview"
}

export interface AiChatState {
  isOpen: boolean
  isMinimized: boolean
  messages: AiChatMessage[]
  isLoading: boolean
  error: string | null
}
