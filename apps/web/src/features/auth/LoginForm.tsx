import { type FormEvent, useId, useState } from "react"
import EyeIcon from "@/components/shared/EyeIcon"
import { errorMessage } from "@/lib/errors"
import { ui } from "@/lib/ui"

// Loose check, the server's 401 decides.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EMAIL_SHAPE_ERROR = "Format email tidak valid."

type LoginFormProps = {
  onLogin: (email: string, password: string) => Promise<void>
  // Known on a page being resumed
  initialEmail?: string
}

// 16px stops phone zoom.
const fieldClass = `${ui.fieldInput} font-sans max-sm:text-base!`

export default function LoginForm({ onLogin, initialEmail = "" }: LoginFormProps) {
  const emailId = useId()
  const passwordId = useId()
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState("")
  const [emailError, setEmailError] = useState("")
  const [passwordError, setPasswordError] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const validateEmail = (value: string) => {
    if (!value) {
      setEmailError("")
      return false
    }
    if (!EMAIL_SHAPE.test(value)) {
      setEmailError(EMAIL_SHAPE_ERROR)
      return false
    }
    setEmailError("")
    return true
  }

  const handleEmailChange = (value: string) => {
    setEmail(value)
    setPasswordError("")
    validateEmail(value)
  }

  const handlePasswordChange = (value: string) => {
    setPassword(value)
    setPasswordError("")
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!validateEmail(email)) return
    if (!password || submitting) return
    // Server throttling can take seconds.
    setSubmitting(true)
    try {
      await onLogin(email, password)
    } catch (err) {
      // Server 401 and 429 details are Indonesian.
      setPasswordError(errorMessage(err, "Gagal masuk"))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className={ui.field}>
        <label className={ui.fieldLabel} htmlFor={emailId}>
          Email
        </label>
        <input
          className={fieldClass}
          type="email"
          id={emailId}
          autoComplete="email"
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? `${emailId}-error` : undefined}
          value={email}
          onChange={(e) => handleEmailChange(e.target.value)}
        />
        {emailError && (
          <span id={`${emailId}-error`} className={ui.fieldError}>
            {emailError}
          </span>
        )}
      </div>

      <div className={ui.field}>
        <label className={ui.fieldLabel} htmlFor={passwordId}>
          Kata Sandi
        </label>
        <div className="relative">
          <input
            className={`${fieldClass} pr-11`}
            type={showPassword ? "text" : "password"}
            id={passwordId}
            autoComplete="current-password"
            // biome-ignore lint/a11y/noAutofocus: the dialog asks only for this
            autoFocus={initialEmail !== ""}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? `${passwordId}-error` : undefined}
            value={password}
            onChange={(e) => handlePasswordChange(e.target.value)}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
            title={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
            className={`absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-sm p-1 text-dark-500 transition hover:text-dark-900 ${ui.focusRing}`}
          >
            {showPassword ? (
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.6 21.6 0 0 1 5.06-5.94" />
                <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a21.6 21.6 0 0 1-3.17 4.19" />
                <path d="M14.12 14.12A3 3 0 0 1 9.88 9.88" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </svg>
            ) : (
              <EyeIcon size={18} strokeWidth={1.8} />
            )}
          </button>
        </div>
        {passwordError && (
          <span id={`${passwordId}-error`} role="alert" className={ui.fieldError}>
            {passwordError}
          </span>
        )}
      </div>

      <button
        className={`${ui.btnPrimary} w-full`}
        type="submit"
        disabled={!email || !password || !!emailError || submitting}
      >
        {submitting ? "Memproses..." : "Masuk"}
      </button>
    </form>
  )
}
