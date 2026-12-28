import LoginForm from "./LoginForm"

const logoImg = "/logo.png"

type LoginProps = {
  onLogin: (email: string, password: string) => Promise<void>
}

export default function Login({ onLogin }: LoginProps) {
  return (
    <div className="flex min-h-screen">
      {/* Brand panel */}
      <div className="relative hidden flex-[0_0_45%] max-w-[45%] flex-col items-center justify-center overflow-hidden bg-[linear-gradient(160deg,var(--color-primary-400)_0%,var(--color-primary-600)_40%,var(--color-primary-800)_100%)] p-12 md:flex">
        <img
          className="pointer-events-none absolute left-1/2 top-1/2 h-[170%] w-[170%] -translate-x-1/2 -translate-y-1/2 object-contain opacity-30"
          src={logoImg}
          alt=""
        />
        <div className="relative z-10 text-center [text-shadow:0_2px_8px_rgba(0,0,0,0.3)]">
          <h1 className="text-3xl font-bold tracking-tight text-white">PT Global Niaga Sakti</h1>
          <p className="mt-1 text-lg text-white/80">Admin Panel</p>
        </div>
      </div>

      {/* Form panel */}
      <div className="flex flex-1 items-center justify-center p-6 md:p-12">
        <div className="w-full max-w-[420px]">
          <h2 className="mb-2 text-3xl font-bold text-dark-900">Halo!</h2>
          <p className="mb-10 text-base text-dark-500">
            Masukkan kredensial Anda untuk mengakses dasbor.
          </p>

          <LoginForm onLogin={onLogin} />
        </div>
      </div>
    </div>
  )
}
