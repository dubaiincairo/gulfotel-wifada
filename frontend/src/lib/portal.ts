/**
 * Gulfotel: the client portal's address when this site has no sign-in of its own
 * (site config `gulfotel_portal_only`, injected by kamra/www/kamra.py), else null.
 * Signed-out visitors and signing out then go to the portal, the only sign-in page.
 */
export function portalUrl(): string | null {
  const w = window as unknown as { kamra_portal?: string | null }
  return w.kamra_portal || null
}

/** Leave for the portal. Returns false when the site keeps its own sign-in. */
export function goToPortal(): boolean {
  const url = portalUrl()
  if (!url) return false
  window.location.replace(url)
  return true
}
