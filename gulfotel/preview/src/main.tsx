import "./mock"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom"
import "./index.css"
import App from "./App"
import { initLang } from "./lib/dir"
import { AuthProvider } from "./lib/auth"
import { CashierAuthProvider } from "./lib/cashierAuth"
import fresh from "./new.json"

const PAGES = [
  { to: "/settings/finance", label: "Finance settings", ar: "المالية" },
  { to: "/settings/booking-engine", label: "Booking page settings", ar: "صفحة الحجز" },
  { to: "/venues", label: "Halls", ar: "القاعات" },
  { to: "/outlets", label: "Outlets", ar: "منافذ البيع" },
]
const texts = new Set(fresh as string[])
function mark() {
  document.querySelectorAll<HTMLElement>("#root :is(p,span,label,h2,h3,h4,div,dt)").forEach((e) => {
    const t = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim()
    if (t && texts.has(t)) e.dataset.fresh = "1"
    else if (e.dataset.fresh) delete e.dataset.fresh
  })
}
function Bar({ restart }: { restart: () => void }) {
  const { pathname } = useLocation()
  const go = useNavigate()
  const last = useRef(PAGES[0].to)
  const [note, setNote] = useState(false)
  useEffect(() => {
    if (PAGES.some((p) => p.to === pathname) || pathname.startsWith("/settings")) last.current = pathname
    else { setNote(true); go(last.current, { replace: true }) }
  }, [pathname, go])
  const next = () => {
    const all = [...document.querySelectorAll<HTMLElement>("[data-fresh]")].filter((e) => e.offsetParent)
    if (!all.length) {
      // on Halls and Outlets the new text is inside the form: open the first one
      document.querySelector<HTMLElement>("table tbody tr")?.click()
      setTimeout(() => document.querySelector("[data-fresh]")?.scrollIntoView({ block: "center" }), 600)
      return
    }
    const i = Number(document.body.dataset.at ?? -1) + 1
    const at = i >= all.length ? 0 : i
    document.body.dataset.at = String(at)
    all[at].scrollIntoView({ block: "center" })
  }
  return (
    <div dir="ltr" lang="en" className="pvbar">
      <b>Wifada PMS preview</b>
      <span>{note ? "Only these screens are in the preview." : "Sample data. Nothing is saved. New texts are highlighted."}</span>
      <nav>{PAGES.map((p) => (
        <button key={p.to} type="button" aria-current={pathname === p.to ? "page" : undefined}
          onClick={() => { setNote(false); delete document.body.dataset.at; go(p.to); restart() }}>{p.label} · <bdi lang="ar">{p.ar}</bdi></button>
      ))}<button type="button" className="nx" onClick={next}>Next new text ↓</button></nav>
    </div>
  )
}
new MutationObserver(() => requestAnimationFrame(mark)).observe(document.getElementById("root")!, { childList: true, subtree: true, characterData: true })
function Preview() {
  const [run, setRun] = useState(0)
  return (
    <>
      <Bar restart={() => setRun((n) => n + 1)} />
      <AuthProvider key={run}><CashierAuthProvider><App /></CashierAuthProvider></AuthProvider>
    </>
  )
}
void initLang().then(() => createRoot(document.getElementById("root")!).render(
  <MemoryRouter initialEntries={["/settings/finance"]}><Preview /></MemoryRouter>,
))
