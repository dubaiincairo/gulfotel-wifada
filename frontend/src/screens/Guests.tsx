import { useEffect, useState } from "react"
import { Columns3, Download, Search, Star } from "lucide-react"
import { Link, useNavigate } from "react-router-dom"
import { call, getCurrentProperty, serverError } from "../lib/api"
import { Badge } from "../components/ui/badge"
import { cur, fmtAmount, moneyLocale } from "../lib/money"
import { useT, uiDateLocale } from "../lib/i18n"
import { Button } from "../components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../components/ui/card"
import { downloadCsv } from "../lib/csv"
import { PagedRows } from "../components/ui/paged"

interface GuestRow {
  name: string
  full_name: string
  phone: string | null
  email: string | null
  vip: 0 | 1
  bookings: number
  stays: number
  nights: number
  lifetime_value: number
  last_stay: string | null
}

const inr = (n: number) =>
  fmtAmount(n)

/** "2026-11-27" as "27 Nov 2026" in the screen's language. */
const fmtDate = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString(uiDateLocale(moneyLocale()), {
    day: "numeric", month: "short", year: "numeric",
  })

// columns a phone hides so the name and value stay readable (the table still
// scrolls sideways for the rest on a wider phone)
const WIDE_ONLY = new Set(["phone", "email", "bookings", "nights", "last_stay"])
const cell = (id: string, cls: string) => cls + (WIDE_ONLY.has(id) ? " hidden sm:table-cell" : "")

// id, header, CSV value; the cell renders below
const COLUMNS = [
  { id: "full_name", label: "Guest", csv: (g: GuestRow) => g.full_name },
  { id: "phone", label: "Phone", csv: (g: GuestRow) => g.phone ?? "" },
  { id: "email", label: "Email", csv: (g: GuestRow) => g.email ?? "" },
  { id: "bookings", label: "Bookings", csv: (g: GuestRow) => g.bookings },
  { id: "stays", label: "Stays", csv: (g: GuestRow) => g.stays },
  { id: "nights", label: "Nights", csv: (g: GuestRow) => g.nights },
  { id: "lifetime_value", label: "Lifetime value", csv: (g: GuestRow) => g.lifetime_value },
  { id: "last_stay", label: "Last stay", csv: (g: GuestRow) => g.last_stay ?? "" },
] as const
type ColId = (typeof COLUMNS)[number]["id"]

// ponytail: per browser, like ResourceScreen's columns; move to Frappe user settings if desks share PCs
const COLS_KEY = "kamra:cols:Guest"

export default function Guests() {
  const { t } = useT()
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(COLS_KEY) || '["email"]'))
    } catch {
      return new Set(["email"])
    }
  })
  const [colsOpen, setColsOpen] = useState(false)
  const toggleCol = (id: string) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else if (next.size < COLUMNS.length - 1) next.add(id)
      try {
        localStorage.setItem(COLS_KEY, JSON.stringify([...next]))
      } catch {
        /* private window: the choice lasts for this visit */
      }
      return next
    })
  const shown = COLUMNS.filter((c) => !hidden.has(c.id))
  const on = (id: ColId) => !hidden.has(id)
  const [rows, setRows] = useState<GuestRow[]>([])
  // an empty table must not say "No guests found" while the list (a few
  // seconds on a big hotel) is still on its way
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const PAGE = 25
  const navigate = useNavigate()

  useEffect(() => {
    let live = true
    setLoading(true)
    const timer = setTimeout(() => {
      call<GuestRow[]>("kamra.api.guests_with_stats", {
        search: search || undefined,
      }).then((r) => {
        if (!live) return
        setRows(r)
        setPage(0)
        setError(false)
      }).catch(() => live && setError(true))
        .finally(() => live && setLoading(false))
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [search])

  const visible = rows.slice(page * PAGE, page * PAGE + PAGE)
  const pages = Math.ceil(rows.length / PAGE)

  function exportCsv() {
    downloadCsv(`guests-${new Date().toISOString().slice(0, 10)}.csv`,
      shown.map((c) => t(c.label)), rows.map((g) => shown.map((c) => c.csv(g))))
  }

  return (
    <>
    <OutreachReview />
    <Card>
      <CardHeader className="flex-wrap gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <CardTitle>{t("Guest History")}</CardTitle>
          <p className="mt-0.5 text-xs text-zinc-400">
            {t("Every guest, their stays and lifetime value. Click for the full journey.")}
          </p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
        <button
          onClick={exportCsv}
          disabled={rows.length === 0}
          title={t("Download the current view as CSV (Excel-ready)")}
          className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-sm text-zinc-500 hover:bg-zinc-50 hover:text-zinc-700 disabled:opacity-50"
        >
          <Download className="size-4" aria-hidden />
          {t("Export")}
        </button>
        <div className="relative">
          <button
            onClick={() => setColsOpen((o) => !o)}
            title={t("Choose which columns this table shows")}
            aria-label={t("Configure table columns")}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-sm text-zinc-500 hover:bg-zinc-50 hover:text-zinc-700"
          >
            <Columns3 className="size-4" aria-hidden />
            {t("Columns")}
          </button>
          {colsOpen && (
            <div className="absolute end-0 z-30 mt-1 w-56 rounded-xl border border-zinc-200 bg-white p-2 shadow-xl">
              {COLUMNS.map((c) => (
                <label
                  key={c.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-zinc-50"
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-brand-600"
                    checked={!hidden.has(c.id)}
                    onChange={() => toggleCol(c.id)}
                  />
                  {t(c.label)}
                </label>
              ))}
              <button
                className="mt-1 w-full rounded-lg px-2 py-1 text-start text-xs text-zinc-400 hover:text-zinc-600"
                onClick={() => setColsOpen(false)}
              >
                {t("Done")}
              </button>
            </div>
          )}
        </div>
        <div className="relative">
          <Search
            className="pointer-events-none absolute start-2.5 top-2 size-4 text-zinc-400"
            aria-hidden
          />
          <input
            type="search"
            className="w-full rounded-lg border border-zinc-300 py-1.5 ps-8 pe-3 text-sm focus:outline-2 focus:outline-brand-600 sm:w-56"
            placeholder={t("Name or phone…")}
            aria-label={t("Search guests by name or phone")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className={"overflow-x-auto transition-opacity" + (loading && rows.length ? " opacity-60" : "")}
          aria-busy={loading}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-start text-xs font-medium uppercase tracking-wider text-zinc-500">
                {shown.map((c) => (
                  <th key={c.id} className={cell(c.id, "py-2 pe-4")}>
                    {c.id === "lifetime_value" ? t("Lifetime {cur}", { cur: cur() }) : t(c.label)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              <PagedRows rows={visible}>{(g) => (
                <tr
                  key={g.name}
                  className="cursor-pointer hover:bg-zinc-50"
                  onClick={() => navigate(`/guests/${encodeURIComponent(g.name)}`)}
                >
                  {on("full_name") && <td className="py-2.5 pe-4">
                    {/* a real link: keyboard and "open in new tab" reach the journey too */}
                    <Link
                      to={`/guests/${encodeURIComponent(g.name)}`}
                      onClick={(e) => e.stopPropagation()}
                      className="font-medium hover:text-brand-700 hover:underline"
                    >
                      {g.full_name}
                    </Link>
                    {Boolean(g.vip) && (
                      <Star
                        className="ms-1.5 inline size-3.5 fill-amber-400 text-amber-400"
                        aria-label={t("VIP")}
                      />
                    )}
                  </td>}
                  {on("phone") && <td className={cell("phone", "py-2.5 pe-4 text-zinc-500")}>
                    {g.phone ? <bdi dir="ltr">{g.phone}</bdi> : "-"}
                  </td>}
                  {on("email") && <td className={cell("email", "py-2.5 pe-4 text-zinc-500")}>
                    {g.email ? <bdi dir="ltr">{g.email}</bdi> : "-"}
                  </td>}
                  {on("bookings") && <td className={cell("bookings", "py-2.5 pe-4 tabular-nums")}>{g.bookings}</td>}
                  {on("stays") && <td className="py-2.5 pe-4 tabular-nums">{g.stays}</td>}
                  {on("nights") && <td className={cell("nights", "py-2.5 pe-4 tabular-nums")}>{g.nights}</td>}
                  {on("lifetime_value") && <td className="whitespace-nowrap py-2.5 pe-4 font-medium tabular-nums">
                    {cur()}{inr(g.lifetime_value)}
                  </td>}
                  {on("last_stay") && <td className={cell("last_stay", "whitespace-nowrap py-2.5 pe-4 text-zinc-500")}>
                    {g.last_stay ? (
                      fmtDate(g.last_stay)
                    ) : (
                      <Badge tone="zinc">{t("never")}</Badge>
                    )}
                  </td>}
                </tr>
              )}</PagedRows>
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={shown.length}
                    className="py-6 text-center text-sm text-zinc-400"
                    role="status"
                  >
                    {loading
                      ? t("Loading guests…")
                      : error
                        ? t("Could not load the guest list. Check the connection and try again.")
                        : search
                          ? t("No guests found.")
                          : t("No guests yet. A guest profile is made with their first booking.")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {/* the list holds up to 200 guests (the server's cap); 25 a page */}
        {pages > 1 && (
          <div className="mt-3 flex items-center justify-between gap-2 text-sm text-zinc-500">
            <span>{t("Page {n} of {total}", { n: page + 1, total: pages })}</span>
            <div className="flex gap-2">
              <Button variant="outline" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                {t("Prev")}
              </Button>
              <Button variant="outline" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>
                {t("Next")}
              </Button>
            </div>
          </div>
        )}
        {rows.length >= 200 && !search && page >= pages - 1 && (
          <p className="mt-2 text-xs text-zinc-400">
            {t("Showing the 200 guests with the highest lifetime value. Search by name or phone to find anyone else.")}
          </p>
        )}
      </CardContent>
    </Card>
    </>
  )
}

interface OutreachDraft {
  name: string
  guest: string
  guest_name: string
  kind: "Post-stay" | "Win-back"
  repeat_guest: 0 | 1
  channel: string
  recipient: string
  message: string
}

/** Thank-you and come-back messages waiting for staff (Settings → Front Desk
 *  → After the stay → Draft for review). Hidden when there are none. */
function OutreachReview() {
  const { t } = useT()
  const navigate = useNavigate()
  const [drafts, setDrafts] = useState<OutreachDraft[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    call<OutreachDraft[]>("kamra.guest_outreach.outreach_drafts", {
      property: getCurrentProperty(),
    }).then(setDrafts, () => setDrafts([]))
  }, [])

  async function act(d: OutreachDraft, send: boolean) {
    setBusy(d.name)
    setError("")
    try {
      const r = await call<{ status: string; error?: string }>(
        send ? "kamra.guest_outreach.approve_outreach" : "kamra.guest_outreach.discard_outreach",
        { outreach: d.name },
      )
      if (r.status === "Failed") setError(t("Not sent: {reason}", { reason: r.error || "" }))
      setDrafts((all) => all.filter((x) => x.name !== d.name))
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(null)
    }
  }

  if (drafts.length === 0) return null
  return (
    <Card className="mb-4">
      <CardHeader>
        <div>
          <CardTitle>{t("Messages to review")}</CardTitle>
          <p className="mt-0.5 text-xs text-zinc-400">
            {t("Thank-you and come-back messages to guests who agreed to marketing. Nothing is sent until you press Send.")}
          </p>
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
        <ul className="divide-y divide-zinc-100">
          <PagedRows rows={drafts} as="li" size={6}>{(d) => (
            <li key={d.name} className="flex flex-wrap items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <button
                    className="font-medium hover:underline"
                    onClick={() => navigate(`/guests/${encodeURIComponent(d.guest)}`)}
                  >
                    {d.guest_name}
                  </button>
                  <Badge tone="zinc">{d.kind === "Post-stay" ? t("Thank-you") : t("Come-back")}</Badge>
                  {Boolean(d.repeat_guest) && <Badge tone="zinc">{t("Repeat guest")}</Badge>}
                  <span className="text-xs text-zinc-400">
                    {t(d.channel)} · {d.recipient}
                  </span>
                </div>
                <p className="mt-1 text-sm text-zinc-600">{d.message}</p>
              </div>
              <div className="flex gap-2">
                <Button disabled={busy === d.name} onClick={() => act(d, true)}>
                  {t("Send")}
                </Button>
                <Button variant="outline" disabled={busy === d.name} onClick={() => act(d, false)}>
                  {t("Discard")}
                </Button>
              </div>
            </li>
          )}</PagedRows>
        </ul>
      </CardContent>
    </Card>
  )
}
