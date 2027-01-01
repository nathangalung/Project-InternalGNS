import NotFoundState from "./NotFoundState"

// Fallback for unmatched routes.
export default function RouteNotFound() {
  return (
    <NotFoundState
      title="Halaman Tidak Ditemukan"
      description="Alamat halaman ini salah atau sudah tidak ada."
      backTo={{ to: "/", label: "Kembali ke Dashboard" }}
      size="page"
    />
  )
}
