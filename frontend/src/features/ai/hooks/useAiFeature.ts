/**
 * features/ai/hooks/useAiFeature.ts
 *
 * React hooks over aiService for feature UIs (no UI is built in the foundation step).
 */
import { useCallback, useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { aiService, type AiApiError } from "../services/ai.service"
import type { AiHistoryMessage, AiLanguage, AiRunResponse } from "../types/ai.types"

/** Which AI features the signed-in user can use, plus quota limits. */
export function useAiStatus(language: AiLanguage = "en", enabled = true) {
  return useQuery({
    queryKey: ["ai", "status", language],
    queryFn: () => aiService.getStatus(language),
    enabled,
    staleTime: 60_000,
    retry: false,
  })
}

/**
 * Chat-style hook for one AI feature. Keeps the conversation history locally and
 * sends the recent turns with each request (the backend re-validates and caps them).
 */
export function useAiFeature(feature: string, language: AiLanguage = "en") {
  const [history, setHistory] = useState<AiHistoryMessage[]>([])

  const mutation = useMutation<AiRunResponse, AiApiError, string>({
    mutationFn: (message) => aiService.run(feature, message, { history, language }),
    onSuccess: (data, message) => {
      setHistory((prev) => [
        ...prev,
        { role: "user", content: message },
        { role: "assistant", content: data.reply },
      ])
    },
  })

  const reset = useCallback(() => {
    setHistory([])
    mutation.reset()
  }, [mutation])

  return {
    history,
    send: mutation.mutateAsync,
    isLoading: mutation.isPending,
    error: mutation.error,
    reset,
  }
}
