import { Fragment } from "react"

// Wraps an email at @ and dots.
export default function EmailText({ email }: { email: string }) {
  const parts = email.split(/(?=[@.])/)
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </>
  )
}
