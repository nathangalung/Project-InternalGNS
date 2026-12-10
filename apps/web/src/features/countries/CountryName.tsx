import { useCountries } from "./hooks"

// Country name, the code until loaded.
export default function CountryName({ code }: { code?: string }) {
  const { data } = useCountries()
  if (!code) return <>-</>
  return <>{data?.find((c) => c.code === code)?.name ?? code}</>
}
