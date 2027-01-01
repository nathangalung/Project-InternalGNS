import LoginForm from "./LoginForm"

const logoImg = "/logo.png"

// Navy fades into the sea.
const shipPhoto =
  "absolute inset-x-0 bottom-0 hidden h-2/3 bg-cover bg-bottom md:block md:bg-[linear-gradient(to_bottom,var(--color-primary-900),color-mix(in_srgb,var(--color-primary-900)_35%,transparent)_45%,color-mix(in_srgb,var(--color-primary-900)_10%,transparent)),url(/login-ship.webp)]"

type LoginProps = {
  onLogin: (email: string, password: string) => Promise<void>
}

export default function Login({ onLogin }: LoginProps) {
  return (
    <div className="flex min-h-screen bg-white max-md:flex-col">
      <div className="relative flex items-center gap-3 bg-primary-900 px-6 py-4 md:w-[40%] md:flex-col md:gap-0 md:px-8 md:py-[6vh]">
        <div aria-hidden="true" className={shipPhoto} />
        <img
          className="relative size-10 object-contain md:size-44 lg:size-56"
          src={logoImg}
          alt=""
        />
        <p className="relative m-0 text-center font-semibold text-white md:text-xl lg:text-3xl">
          PT Global Niaga Sakti
        </p>
      </div>

      <main className="flex flex-1 justify-center p-6 max-md:pt-12 md:items-center md:p-12">
        <div className="w-full max-w-[380px]">
          <h1 className="m-0 mb-6 text-2xl font-semibold text-dark-900">Masuk</h1>
          <LoginForm onLogin={onLogin} />
        </div>
      </main>
    </div>
  )
}
