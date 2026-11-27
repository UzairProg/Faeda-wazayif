import { API_CONFIG } from "@/config/api"
import { COOKIE_SESSION_TOKEN, isBearerToken } from "@/lib/auth-token"
import type { LoginCredentials, RegisterDTO, AuthResponse, ForgotPasswordDTO, ResetPasswordDTO, AuthUser } from "../types/auth.types"

function normalizeAuthRole(role: any): "candidate" | "company" | "university" | "admin" {
  if (!role) return "candidate"
  const r = String(role).toLowerCase()
  if (r.includes("admin")) return "admin"
  if (r.includes("company") || r.includes("employer")) return "company"
  if (r.includes("univ") || r.includes("prof")) return "university"
  return "candidate"
}

/** The session could not be checked (network/server problem). Not the same as "signed out". */
export class SessionCheckUnavailableError extends Error {
  readonly status: number | null
  constructor(status: number | null = null) {
    super("Session check unavailable")
    this.name = "SessionCheckUnavailableError"
    this.status = status
  }
}

class AuthService {

  async login(credentials: LoginCredentials): Promise<AuthResponse> {
    try {
      const response = await fetch(`${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.AUTH.LOGIN}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          email: credentials.email.trim(),
          password: credentials.password,
        }),
        credentials: "include",
      })

      const responseData = await response.json().catch(() => null)

      if (!response.ok) {
        const msg =
          responseData?.message ||
          "بيانات الدخول غير صحيحة. يرجى التأكد من البريد الإلكتروني وكلمة المرور."
        throw new Error(msg)
      }

      const receivedToken = responseData?.token || COOKIE_SESSION_TOKEN

      // Verify and restore full canonical session
      const restoredUser = await this.checkSession(receivedToken)
      const rawRole = responseData?.role || responseData?.user?.role || "candidate"
      const finalRole = normalizeAuthRole(restoredUser?.role || rawRole)

      const finalUser: AuthUser = restoredUser
        ? { ...restoredUser, role: finalRole }
        : responseData?.user
        ? {
            id: String(responseData.user.id || responseData.user.user_id),
            email: responseData.user.email,
            role: finalRole,
            name: responseData.user.name || responseData.user.fullname || "",
          }
        : {
            id: credentials.email,
            email: credentials.email,
            role: normalizeAuthRole(credentials.email.toLowerCase().includes("admin") ? "admin" : "candidate"),
            name: credentials.email.split("@")[0],
          }

      return {
        user: finalUser,
        token: receivedToken,
        message: "تم تسجيل الدخول بنجاح",
      }
    } catch (err: any) {
      if (err instanceof TypeError) {
        // Backend unreachable (server down, network or blocked cross-origin request).
        // Never fabricate a session: report the real problem.
        throw new Error("تعذر الاتصال بالخادم. يرجى التأكد من تشغيل الخادم والاتصال بالشبكة.")
      }
      throw err
    }
  }

  async register(data: RegisterDTO): Promise<AuthResponse> {
    try {
      if (data.role === "university") {
        const response = await fetch(`${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.AUTH.REGISTER_UNIVERSITY}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            name_ar: data.name.trim(),
            name_en: data.universityNameEn?.trim() || "",
            email: data.email.trim(),
            password: data.password,
            location: data.location?.trim() || "المملكة العربية السعودية",
            institution_type: data.institutionType || "جامعة حكومية",
          }),
          credentials: "include",
        })

        const resData = await response.json().catch(() => null)

        if (!response.ok) {
          const msg = resData?.message || "فشل تسجيل المؤسسة التعليمية. يرجى التحقق من البيانات المدخلة."
          throw new Error(msg)
        }

        const receivedToken = resData?.token || COOKIE_SESSION_TOKEN
        return {
          user: {
            id: String(resData?.user?.id || data.email),
            email: data.email.trim(),
            role: "university",
            name: data.name.trim(),
          },
          token: receivedToken,
          message: resData?.message || "تم إنشاء حساب المؤسسة التعليمية بنجاح.",
        }
      }

      const names = data.name.trim().split(" ")
      const fName = names[0] || data.name
      const lName = names.slice(1).join(" ")
      const mobile = "0500000000" // Default mobile fallback required by Flask model

      const userrole = data.role === "company" ? "company" : "customers"

      // JSON request: the backend answers with explicit JSON success/error (and JSON requests
      // to /register are CSRF-exempt), so a failure can never be mistaken for success.
      const response = await fetch(`${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.AUTH.REGISTER}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          fName,
          lName,
          email: data.email.trim(),
          phoneNumber: mobile,
          password: data.password,
          userrole,
        }),
        credentials: "include",
      })

      const resData = await response.json().catch(() => null)
      if (!response.ok || !resData?.success) {
        throw new Error(resData?.message || "فشل إنشاء الحساب. يرجى التحقق من البيانات المدخلة.")
      }

      // The account now exists: sign in for real to obtain a genuine session + signed token.
      const loggedIn = await this.login({ email: data.email.trim(), password: data.password })
      return { ...loggedIn, message: resData.message || "تم إنشاء الحساب بنجاح." }
    } catch (err: any) {
      if (err.name === "TypeError" && err.message.includes("fetch")) {
        throw new Error("تعذر الاتصال بالخادم. يرجى التأكد من تشغيل الخادم والاتصال بالشبكة.")
      }
      throw err
    }
  }

  async requestPasswordReset(data: ForgotPasswordDTO): Promise<{ message: string }> {
    try {
      const formData = new URLSearchParams()
      formData.append("email", data.email.trim())

      const response = await fetch(`${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.AUTH.FORGOT_PASSWORD}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html,application/xhtml+xml,application/xml,application/json",
        },
        body: formData.toString(),
        credentials: "include",
      })

      const responseText = await response.text()

      if (responseText.includes("Email not found") || responseText.includes("غير موجود")) {
        throw new Error("البريد الإلكتروني غير مسجل في المنظومة.")
      }

      return {
        message: "تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني بنجاح.",
      }
    } catch (err: any) {
      if (err.name === "TypeError" && err.message.includes("fetch")) {
        throw new Error("تعذر الاتصال بالخادم. يرجى التأكد من تشغيل الخادم والاتصال بالشبكة.")
      }
      throw err
    }
  }

  async resetPassword(data: ResetPasswordDTO): Promise<{ message: string }> {
    try {
      const formData = new URLSearchParams()
      formData.append("password1", data.password)
      formData.append("password2", data.password)

      const response = await fetch(`${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.AUTH.RESET_PASSWORD}?token=${data.token}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html,application/xhtml+xml,application/xml,application/json",
        },
        body: formData.toString(),
        credentials: "include",
      })

      const responseText = await response.text()

      if (responseText.includes("Invalid token") || responseText.includes("غير صالح")) {
        throw new Error("رابط التعيين غير صالح أو انتهت صلاحيته.")
      }

      return {
        message: "تم تغيير كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول.",
      }
    } catch (err: any) {
      if (err.name === "TypeError" && err.message.includes("fetch")) {
        throw new Error("تعذر الاتصال بالخادم. يرجى التأكد من تشغيل الخادم والاتصال بالشبكة.")
      }
      throw err
    }
  }

  async logout(): Promise<void> {
    try {
      await fetch(`${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.AUTH.LOGOUT}`, {
        method: "GET",
        credentials: "include",
      })
    } catch {
      // Ignore logout errors silently
    }
  }

  async checkSession(tokenOverride?: string): Promise<AuthUser | null> {
    try {
      return (await this.restoreSession(tokenOverride))?.user ?? null
    } catch {
      return null
    }
  }

  /**
   * Ask the backend whether there is a genuine session (signed Bearer token or the Flask
   * session cookie). Demo / offline tokens are never trusted and never sent. When the
   * backend confirms a session it also returns a fresh signed token, passed back here.
   */
  async restoreSession(tokenOverride?: string): Promise<{ user: AuthUser; token?: string } | null> {
    let activeToken = tokenOverride
    if (!activeToken) {
      try {
        const raw = localStorage.getItem("auth-storage")
        if (raw) activeToken = JSON.parse(raw)?.state?.token
      } catch {
        // Ignore
      }
    }
    if (!isBearerToken(activeToken)) activeToken = undefined

    const headers: Record<string, string> = { Accept: "application/json" }
    if (activeToken) headers["Authorization"] = `Bearer ${activeToken}`

    // /api/v1/auth/me is the single source of truth. A network error or server error
    // THROWS (session state unknown - callers keep the user signed in); only an explicit
    // "authenticated: false" answer returns null (confirmed signed out).
    let meResponse: Response
    try {
      meResponse = await fetch(`${API_CONFIG.BASE_URL}${API_CONFIG.ENDPOINTS.AUTH.ME}`, {
        method: "GET",
        headers,
        credentials: "include",
      })
    } catch {
      throw new SessionCheckUnavailableError()
    }
    if (!meResponse.ok) throw new SessionCheckUnavailableError(meResponse.status)

    const meData = await meResponse.json().catch(() => null)
    if (!meData || typeof meData !== "object") throw new SessionCheckUnavailableError(meResponse.status)
    if (meData.authenticated && meData.user) {
      return {
        user: {
          id: String(meData.user.id || meData.user.user_id),
          email: meData.user.email || "",
          role: normalizeAuthRole(meData.role || meData.user.role),
          name: meData.user.name || meData.user.fullname || "",
        },
        token: isBearerToken(meData.token) ? meData.token : undefined,
      }
    }
    return null
  }
}

export const authService = new AuthService()
