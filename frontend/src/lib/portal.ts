/**
 * Gulfotel: the client portal's address when this site has no sign-in of its own
 * (site config `gulfotel_portal_only`, injected by kamra/www/kamra.py), else null.
 * Signed-out visitors and signing out then go to the portal, the only sign-in page.
 */
export function portalUrl(): string | null {
  const w = window as unknown as { kamra_portal?: string | null }
  return w.kamra_portal || null
}

/** Leave for the portal's home (signing out). Returns false when the site keeps its own sign-in. */
export function goToPortal(): boolean {
  const url = portalUrl()
  if (!url) return false
  window.location.replace(url)
  return true
}

const OPENED_AT = "kamra_portal_open_at"

/**
 * Signed out: sign in through the portal and come back here by itself. The server's /login sends
 * the visitor to the portal's link that opens this site again and remembers `here` for the way
 * back (kamra/gulfotel_sso.py). If that already happened in the last minute and the visitor is
 * still signed out (cookies refused, no access), stop at the portal's home instead of looping.
 */
export function openViaPortal(here?: string): boolean {
  const url = portalUrl()
  if (!url) return false
  let recent = false
  try {
    recent = Date.now() - Number(sessionStorage.getItem(OPENED_AT) || 0) < 60_000
    sessionStorage.setItem(OPENED_AT, String(Date.now()))
  } catch {
    // storage blocked: still go, the portal's own limits stop any loop
  }
  if (recent) {
    window.location.replace(url)
    return true
  }
  const page = here ?? window.location.pathname + window.location.search
  window.location.replace(`/login?redirect-to=${encodeURIComponent(page)}`)
  return true
}
