import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import "./index.css"
import App from "./App"
import { initTheme } from "./lib/theme"
import { initLang } from "./lib/dir"
import { asset } from "./lib/asset"
import { AuthProvider } from "./lib/auth"
import { CashierAuthProvider } from "./lib/cashierAuth"
import { callGuest } from "./lib/api"
import { startGuestPage } from "./lib/early"
import { ROUTER_BASENAME } from "./lib/routing"

initTheme()

// Favicons, base-aware (see index.html note).
function setIcon(rel: string, href: string, type?: string) {
  const link = document.createElement("link")
  link.rel = rel
  link.href = asset(href)
  if (type) link.type = type
  document.head.appendChild(link)
}
setIcon("icon", "wifada-mark.svg", "image/svg+xml")
setIcon("icon", "wifada-favicon-32.png", "image/png")
setIcon("apple-touch-icon", "wifada-apple-touch-180.png")

// Offline (#228): the service worker keeps the app shell and built files
// (kamra/www/kamra-sw.min.js, served at the site root so it may control
// /kamra). Production only; the dev server has no /kamra.
function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return
  if (!location.pathname.startsWith("/pms")) return
  navigator.serviceWorker.register("/kamra-sw.min.js", { scope: "/pms" })
    .then(() => navigator.serviceWorker.ready)
    .then((reg) => {
      const loaded = performance.getEntriesByType("resource").map((e) => e.name)
      reg.active?.postMessage({ cache: loaded })
    })
    .catch(() => undefined) // offline support is a bonus, never a blocker
}
registerServiceWorker()

// The site root (and any address outside the app's base) is the hotel's
// public front door: the server already titles it "Book direct". Without
// this the router matches nothing under its basename and the page is blank.
if (import.meta.env.PROD && ROUTER_BASENAME !== "/" && !location.pathname.startsWith(ROUTER_BASENAME)) {
  const rest = location.pathname === "/" ? "/book" : location.pathname
  history.replaceState(history.state, "", ROUTER_BASENAME + rest + location.search + location.hash)
}

function mount() {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <BrowserRouter basename={ROUTER_BASENAME}>
        <AuthProvider>
          <CashierAuthProvider>
            <App />
          </CashierAuthProvider>
        </AuthProvider>
      </BrowserRouter>
    </StrictMode>,
  )
}

const guestPage = startGuestPage(location.pathname.slice(ROUTER_BASENAME === "/" ? 0 : ROUTER_BASENAME.length), location.search, callGuest)

// Wait for the active locale chunk so the first paint is already
// translated; English skips the network round-trip.
void Promise.all([initLang(), guestPage.catch(() => undefined)]).then(mount)
