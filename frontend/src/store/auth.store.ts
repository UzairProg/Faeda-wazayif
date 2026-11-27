import { create } from "zustand"
import { persist } from "zustand/middleware"
import { authService } from "@/features/auth/services/auth.service"
import type { AuthUser } from "@/features/auth/types/auth.types"
import { COOKIE_SESSION_TOKEN, isGenuineSessionToken } from "@/lib/auth-token"

interface AuthStore {
  user: AuthUser | null
  token: string | null
  isAuthenticated: boolean
  isCheckingSession: boolean
  login: (user: AuthUser, token: string) => void
  logout: () => Promise<void>
  checkSession: () => Promise<void>
}

type PersistedAuth = Pick<AuthStore, "user" | "token">

const SIGNED_OUT = { user: null, token: null, isAuthenticated: false } as const

/**
 * The store starts SIGNED OUT. A session only exists after a genuine login or after the
 * backend confirms one (checkSession). Demo / offline placeholder tokens are never a
 * session: they are refused by login() and purged from persisted storage on load.
 */
export const useAuthStore = create<AuthStore>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isAuthenticated: false,
      // True until the first checkSession() (run from App on mount) completes, so guarded
      // pages show the loader instead of bouncing a returning user to the login page.
      isCheckingSession: true,

      login: (user, token) => {
        if (!isGenuineSessionToken(token)) {
          console.warn("[auth] Ignored a demo/offline token: it is not a genuine FAEDA session.")
          return
        }
        set({ user, token, isAuthenticated: true, isCheckingSession: false })
      },

      logout: async () => {
        await authService.logout()
        // Remove this browser session's AI chat transcripts (they belong to the signed-in account).
        try {
          Object.keys(sessionStorage)
            .filter((k) => k.startsWith("faeda-ai-chat:"))
            .forEach((k) => sessionStorage.removeItem(k))
        } catch {
          // Storage unavailable: nothing to clear.
        }
        set({ ...SIGNED_OUT, isCheckingSession: false })
      },

      checkSession: async () => {
        set({ isCheckingSession: true })
        try {
          const restored = await authService.restoreSession(get().token ?? undefined)
          if (restored) {
            set({
              user: restored.user,
              // Prefer the fresh signed token from the backend; keep a still-genuine stored one.
              token: restored.token ?? (isGenuineSessionToken(get().token) ? get().token : COOKIE_SESSION_TOKEN),
              isAuthenticated: true,
            })
          } else {
            // The backend explicitly said "not authenticated" (signed out / expired).
            set({ ...SIGNED_OUT })
          }
        } catch {
          // Backend unreachable or erroring: the session state is UNKNOWN, not invalid.
          // Keep a genuine persisted session instead of logging the user out on a refresh.
          const { user, token } = get()
          set(user && isGenuineSessionToken(token) ? { isAuthenticated: true } : { ...SIGNED_OUT })
        } finally {
          set({ isCheckingSession: false })
        }
      },
    }),
    {
      name: "auth-storage",
      // Persist only the identity; flags are derived on load.
      partialize: (state): PersistedAuth => ({ user: state.user, token: state.token }),
      // Drop persisted demo/offline sessions (including those saved by older builds).
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<PersistedAuth>
        if (saved.user && isGenuineSessionToken(saved.token)) {
          return { ...current, user: saved.user, token: saved.token, isAuthenticated: true }
        }
        return { ...current, ...SIGNED_OUT }
      },
    }
  )
)
