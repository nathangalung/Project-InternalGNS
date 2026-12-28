import { useEffect, useState } from "react"
import Modal from "@/components/shared/Modal"
import { offerResume } from "@/lib/session"
import { ui } from "@/lib/ui"
import * as auth from "./api"
import { clearAuthState, useAuth, useMe } from "./hooks"
import LoginForm from "./LoginForm"

// The page below keeps its input.
export default function SessionExpired() {
  const { expired } = useAuth()
  useEffect(offerResume, [])
  return expired ? <ResumeDialog /> : null
}

function ResumeDialog() {
  const { login } = useAuth()
  const { data: me } = useMe()
  // Leaving loses input, so ask first.
  const [leaving, setLeaving] = useState(false)
  if (leaving) {
    return (
      <Modal
        title="Keluar dari Halaman Ini?"
        onClose={() => setLeaving(false)}
        className="sm:max-w-[480px]"
        footer={
          <>
            <button type="button" className={ui.modalCancel} onClick={() => setLeaving(false)}>
              Kembali
            </button>
            <button type="button" className={ui.modalSubmit} onClick={clearAuthState}>
              Keluar
            </button>
          </>
        }
      >
        <p className="m-0 text-sm text-dark-600">
          Isian yang belum disimpan di halaman ini akan hilang.
        </p>
      </Modal>
    )
  }
  return (
    <Modal title="Sesi Berakhir" onClose={() => setLeaving(true)} className="sm:max-w-[480px]">
      <div className="pb-2 sm:pb-6">
        <p className="m-0 mb-6 text-sm text-dark-600">
          Masuk lagi untuk melanjutkan. Isian di halaman ini tetap ada selama halaman tidak ditutup.
        </p>
        <LoginForm
          initialEmail={me?.email}
          onLogin={async (email, password) => login((await auth.login(email, password)).token)}
        />
      </div>
    </Modal>
  )
}
