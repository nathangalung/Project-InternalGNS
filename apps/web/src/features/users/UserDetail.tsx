import { useId, useState } from "react"
import FieldError from "@/components/shared/FieldError"
import FormActions from "@/components/shared/FormActions"
import NavTrail from "@/components/shared/NavTrail"
import RecordHeader from "@/components/shared/RecordHeader"
import StatusSwitch from "@/components/shared/StatusSwitch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useMe } from "@/features/auth/hooks"
import * as usersApi from "@/features/users/api"
import ChangeOwnPasswordModal from "@/features/users/ChangeOwnPasswordModal"
import { useEndOwnSession, useUpdateUser } from "@/features/users/hooks"
import PasswordChecklist from "@/features/users/PasswordChecklist"
import PasswordInput from "@/features/users/PasswordInput"
import { passwordIsValid } from "@/features/users/password"
import { endsSessions, ROLE_HINT, ROLE_LABEL, ROLE_ORDER } from "@/features/users/roles"
import { useRecordForm } from "@/hooks/useRecordForm"
import { errorMessage } from "@/lib/errors"
import { formErrors, isInlineFormError } from "@/lib/form-errors"
import { listCrumb } from "@/lib/nav-trail"
import { ui } from "@/lib/ui"
import { EMAIL_ERROR, isValidEmail } from "@/lib/validation"
import type { UserRow } from "@/types/api"

type UserDetailProps = {
  user: UserRow
}

function formOf(u: UserRow) {
  return { name: u.name, email: u.email, role: u.role, isActive: u.isActive }
}

// Opened without a trail.
const fallback = [listCrumb("/users")]

const FIELDS = ["name", "email", "password", "role"] as const

type Field = (typeof FIELDS)[number]

export default function UserDetail({ user }: UserDetailProps) {
  const { form, set, dirty: edited, merged, restart } = useRecordForm(formOf(user))
  const { name, email, role, isActive } = form
  const [password, setPassword] = useState("")
  const [showChangeOwn, setShowChangeOwn] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({})

  const fid = useId()
  const checklistId = useId()

  const { data: me } = useMe()
  const isSelf = me?.id === user.id
  const updateUser = useUpdateUser()
  const endSession = useEndOwnSession()

  const dirty = edited || password.length > 0
  const willEndSessions = endsSessions(user, { role, isActive, password })

  const clearField = (field: Field) => {
    setFieldErrors((p) => ({ ...p, [field]: undefined }))
  }

  const handleCancel = () => {
    restart(formOf(user))
    setPassword("")
    setFieldErrors({})
    setSubmitError(null)
  }

  const handleSubmit = async () => {
    setSubmitError(null)
    const errs: Partial<Record<Field, string>> = {}
    if (!name.trim()) errs.name = "Nama wajib diisi."
    if (!email.trim()) errs.email = "Email wajib diisi."
    // An older address may stay.
    else if (email.trim() !== user.email && !isValidEmail(email.trim())) errs.email = EMAIL_ERROR
    if (password.length > 0 && !passwordIsValid(password))
      errs.password = "Kata sandi belum memenuhi semua aturan."
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs)
      return
    }
    let now: UserRow
    try {
      now = await usersApi.get(user.id)
    } catch (err) {
      setSubmitError(errorMessage(err, "Gagal menyimpan perubahan."))
      return
    }
    const f = merged(formOf(now))
    const endsOwnSession = isSelf && endsSessions(now, { ...f, password })
    try {
      const saved = await updateUser.mutateAsync({
        id: user.id,
        input: {
          name: f.name.trim(),
          email: f.email.trim(),
          role: f.role,
          isActive: f.isActive,
          ...(password ? { password } : {}),
        },
        endsOwnSession,
      })
      if (endsOwnSession) {
        endSession("Akses akun Anda berubah. Silakan masuk kembali.")
        return
      }
      restart(formOf(saved))
      setPassword("")
      setFieldErrors({})
    } catch (err) {
      if (err instanceof usersApi.PartialUserUpdateError) {
        restart(f)
        const split = formErrors(err.passwordError, FIELDS, "Kata sandi gagal diperbarui.")
        setFieldErrors(split.fields)
        setSubmitError(
          `Profil tersimpan, tetapi kata sandi gagal diperbarui.${split.banner ? ` ${split.banner}` : ""}`,
        )
        return
      }
      // Other failures are toasted by the hook.
      if (!isInlineFormError(err)) return
      const split = formErrors(err, FIELDS, "Gagal menyimpan perubahan.")
      setFieldErrors(split.fields)
      setSubmitError(split.banner)
    }
  }

  const inputCls = (error?: string) => `${ui.fieldInput} ${error ? "border-error" : ""}`

  return (
    <div className={ui.pageContent}>
      <NavTrail current={`Pengguna ${user.name}`} fallback={fallback} />

      <RecordHeader name={user.name} isActive={user.isActive} />

      <section aria-labelledby={`${fid}-data`} className={`${ui.panel} flex flex-col gap-5`}>
        <h2 id={`${fid}-data`} className={ui.sectionTitle}>
          Data Pengguna
        </h2>

        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-name`} className={ui.fieldLabel}>
                Nama Lengkap
              </label>
              <input
                id={`${fid}-name`}
                type="text"
                value={name}
                autoComplete="off"
                aria-invalid={!!fieldErrors.name || undefined}
                aria-describedby={fieldErrors.name ? `${fid}-name-error` : undefined}
                onChange={(e) => {
                  set({ name: e.target.value })
                  clearField("name")
                }}
                className={inputCls(fieldErrors.name)}
              />
            </div>
            <FieldError id={`${fid}-name-error`} message={fieldErrors.name} />
          </div>

          <div>
            <div className={ui.field}>
              <label htmlFor={`${fid}-email`} className={ui.fieldLabel}>
                Alamat Email
              </label>
              <input
                id={`${fid}-email`}
                type="email"
                value={email}
                autoComplete="off"
                aria-invalid={!!fieldErrors.email || undefined}
                aria-describedby={fieldErrors.email ? `${fid}-email-error` : undefined}
                onChange={(e) => {
                  set({ email: e.target.value })
                  clearField("email")
                }}
                className={inputCls(fieldErrors.email)}
              />
            </div>
            <FieldError id={`${fid}-email-error`} message={fieldErrors.email} />
          </div>

          <div>
            <div className={ui.field}>
              <label id={`${fid}-role-label`} htmlFor={`${fid}-role`} className={ui.fieldLabel}>
                Peran
              </label>
              <Select
                modal={false}
                items={ROLE_LABEL}
                value={role}
                onValueChange={(next) => {
                  if (next === null) return
                  set({ role: next })
                  clearField("role")
                }}
              >
                <SelectTrigger
                  id={`${fid}-role`}
                  aria-labelledby={`${fid}-role-label ${fid}-role-value`}
                >
                  <SelectValue id={`${fid}-role-value`} />
                </SelectTrigger>
                <SelectContent>
                  {ROLE_ORDER.map((r) => (
                    <SelectItem key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="m-0 mt-1.5 text-[13px] text-dark-600">{ROLE_HINT[role]}</p>
            <FieldError id={`${fid}-role-error`} message={fieldErrors.role} />
          </div>

          {isSelf ? (
            <div className={`${ui.field} items-start`}>
              <span className={ui.fieldLabel}>Kata Sandi</span>
              <button
                type="button"
                className={ui.btnOutline}
                onClick={() => setShowChangeOwn(true)}
              >
                Ubah Kata Sandi
              </button>
            </div>
          ) : (
            <div>
              <div className={ui.field}>
                <label htmlFor={`${fid}-password`} className={ui.fieldLabel}>
                  Kata Sandi Baru
                </label>
                <PasswordInput
                  id={`${fid}-password`}
                  value={password}
                  onChange={(v) => {
                    setPassword(v)
                    clearField("password")
                  }}
                  autoComplete="new-password"
                  className={inputCls(fieldErrors.password)}
                  invalid={!!fieldErrors.password}
                  describedBy={
                    fieldErrors.password ? `${fid}-password-error ${checklistId}` : checklistId
                  }
                />
              </div>
              <FieldError id={`${fid}-password-error`} message={fieldErrors.password} />
              <PasswordChecklist id={checklistId} value={password} />
            </div>
          )}
        </div>

        <StatusSwitch
          label="Status Akun"
          hint="Menonaktifkan akun akan segera memutuskan semua sesi aktif dan mencegah pengguna masuk kembali ke sistem."
          on={isActive}
          onChange={(on) => set({ isActive: on })}
        />

        {submitError && (
          <div role="alert" className={ui.alert}>
            {submitError}
          </div>
        )}

        <FormActions
          dirty={dirty}
          saving={updateUser.isPending}
          onCancel={handleCancel}
          onSave={handleSubmit}
          note={
            dirty &&
            willEndSessions && (
              <p className="m-0 mr-auto text-[13px] text-accent-800">
                {isSelf
                  ? "Perubahan ini mengakhiri sesi Anda. Anda perlu masuk kembali."
                  : "Pengguna akan keluar dari semua sesi."}
              </p>
            )
          }
        />
      </section>

      {showChangeOwn && <ChangeOwnPasswordModal onClose={() => setShowChangeOwn(false)} />}
    </div>
  )
}
