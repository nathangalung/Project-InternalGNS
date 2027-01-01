import { API_BASE } from "@/lib/api-base"
import type { RefreshResponse } from "@/types/api"

// Token in memory, rotations under Web Lock.

const LOCK_NAME = "gns-session"
const CHANNEL_NAME = "gns-session"
// Keys an older build kept in sessionStorage.
const STORED_TOKEN_KEYS = ["gns_token", "gns_refresh_token", "gns_auth"]
// API needs it on refresh and logout.
const CSRF_HEADER = "X-GNS-CSRF"
// A rate-limited refresh waits once.
const DEFAULT_RETRY_WAIT_MS = 1_000
const MAX_RETRY_WAIT_MS = 60_000

type TabMessage = { type: "rotated" | "signedIn"; token: string } | { type: "ended" }

// An ended session a login may resume.
type Expired = {
  owner: string
  renewed: Promise<string | null>
  settle: (token: string | null) => void
}

let accessToken: string | null = null
let expired: Expired | null = null
// Mounted pages that can ask again.
let hosts = 0
// Bumped whenever the session changes hands.
let generation = 0
// The generation whose restore was refused.
let refusedIn = -1
let channel: BroadcastChannel | null = null
let inFlight: Promise<string | null> | null = null
// In-tab queue without Web Locks.
let queue: Promise<unknown> = Promise.resolve()
const listeners = new Set<() => void>()

export function getAccessToken(): string | null {
  return accessToken
}

export function isSignedIn(): boolean {
  return accessToken !== null
}

// Ended, but the page still waits.
export function isExpired(): boolean {
  return expired !== null
}

// User and role behind a token.
function tokenOwner(token: string): string {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
    const { sub, role } = JSON.parse(atob(part)) as { sub?: unknown; role?: unknown }
    return `${sub}:${role}`
  } catch {
    return ""
  }
}

export function sameOwner(a: string, b: string): boolean {
  return tokenOwner(a) === tokenOwner(b)
}

// Whose page this is, null when out.
export function sessionOwner(): string | null {
  return accessToken !== null ? tokenOwner(accessToken) : (expired?.owner ?? null)
}

// Change feed for React.
export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function setToken(token: string | null, next: Expired | null = null): void {
  if (token === accessToken && next === expired) return
  const was = expired
  accessToken = token
  expired = next
  for (const listener of listeners) listener()
  // Another user's login never replays these.
  was?.settle(token !== null && tokenOwner(token) === was.owner ? token : null)
}

function post(message: TabMessage): void {
  channel?.postMessage(message)
}

function isTabMessage(data: unknown): data is TabMessage {
  if (!data || typeof data !== "object") return false
  const m = data as Record<string, unknown>
  return (
    m.type === "ended" ||
    ((m.type === "rotated" || m.type === "signedIn") && typeof m.token === "string")
  )
}

function receive(data: unknown): void {
  if (!isTabMessage(data)) return
  if (data.type === "ended") {
    // An expired page keeps its input.
    if (expired === null) endSession()
    return
  }
  // A signed-out tab stays signed out.
  if (sessionOwner() === null) return
  if (data.type === "signedIn") generation++
  setToken(data.token)
}

// Old sessionStorage tokens are removed unread.
export function startSession(): void {
  try {
    for (const key of STORED_TOKEN_KEYS) sessionStorage.removeItem(key)
  } catch {
    // Blocked storage holds nothing to purge.
  }
  if (channel || typeof BroadcastChannel !== "function") return
  channel = new BroadcastChannel(CHANNEL_NAME)
  channel.onmessage = (event: MessageEvent) => receive(event.data)
}

// Web Locks across tabs, else per tab.
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const locks: LockManager | undefined = globalThis.navigator?.locks
  if (locks) return locks.request(LOCK_NAME, work)
  const run = queue.then(work)
  queue = run.then(
    () => {},
    () => {},
  )
  return run
}

function postAuth(path: string): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { [CSRF_HEADER]: "1" },
  })
}

// Delta-seconds only, else wait 1 second.
function retryWait(res: Response): number {
  const value = res.headers.get("Retry-After")?.trim()
  if (!value || !/^\d+$/.test(value)) return DEFAULT_RETRY_WAIT_MS
  return Math.min(Number(value) * 1000, MAX_RETRY_WAIT_MS)
}

// Null refuses, an outage throws.
async function requestToken(): Promise<string | null> {
  try {
    let res = await postAuth("/auth/refresh")
    // Limiter refuses before reading the cookie.
    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, retryWait(res)))
      res = await postAuth("/auth/refresh")
    }
    if (res.status === 401 || res.status === 403) return null
    if (res.ok) return ((await res.json()) as RefreshResponse).token
  } catch {
    // Offline counts as an outage.
  }
  throw new Error("Server sedang tidak bisa dihubungi. Coba lagi sebentar lagi.")
}

async function rotate(stale: string | null): Promise<string | null> {
  const started = generation
  return exclusive(async () => {
    // A peer tab rotated meanwhile.
    if (accessToken !== null && accessToken !== stale) return accessToken
    const token = await requestToken()
    // Signed out or in again meanwhile.
    if (generation !== started || token === null) return null
    setToken(token)
    post({ type: "rotated", token })
    return token
  })
}

// Newer held token skips another rotation.
export function refreshSession(stale: string | null = accessToken): Promise<string | null> {
  inFlight ??= rotate(stale).finally(() => {
    inFlight = null
  })
  return inFlight
}

// Refused restore waits for a session change.
export async function restoreSession(): Promise<boolean> {
  if (accessToken !== null) return true
  if (expired !== null) return (await expired.renewed) !== null
  if (refusedIn === generation) return false
  const started = generation
  const token = await refreshSession(null)
  if (token === null && generation === started) refusedIn = started
  return token !== null
}

// Other open tabs take the login over.
export function signIn(token: string): void {
  generation++
  setToken(token)
  post({ type: "signedIn", token })
}

// Local only, other tabs are not told.
export function endSession(): void {
  generation++
  setToken(null)
}

// A mounted page asks for the login.
export function offerResume(): () => void {
  hosts++
  return () => {
    hosts--
    if (hosts === 0 && expired !== null) endSession()
  }
}

// Waits for a login, null when over.
export function renewSession(stale: string | null): Promise<string | null> {
  if (expired === null && accessToken !== null && accessToken === stale && hosts > 0) {
    generation++
    let settle: Expired["settle"] = () => {}
    const renewed = new Promise<string | null>((resolve) => {
      settle = resolve
    })
    setToken(null, { owner: tokenOwner(accessToken), renewed, settle })
  }
  if (expired !== null) return expired.renewed
  if (accessToken === stale) endSession()
  return Promise.resolve(accessToken)
}

// Revoke queues behind any running rotation.
export function signOut(): Promise<void> {
  endSession()
  const revoked = exclusive(async () => {
    try {
      await postAuth("/auth/logout")
    } catch {
      // The cookie dies with its refresh expiry.
    }
  })
  post({ type: "ended" })
  return revoked
}
