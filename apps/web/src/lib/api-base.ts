// "/api/v1" unless VITE_API_URL sets host.
export const API_BASE = (import.meta.env.VITE_API_URL ?? "/api/v1").replace(/\/+$/, "")
