import { useCallback, useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, Target } from "lucide-react"

import { call, getCurrentProperty } from "../lib/api"
import { serverError } from "../lib/resource"
import { Button } from "../components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card"
import { cur, fmtAmount } from "../lib/money"
import { t as translate, tn, useUILanguage, uiDateLocale } from "../lib/i18n"
import { PagedRows } from "../components/ui/paged"

const inr = (n: number) =>
  fmtAmount(n || 0)

interface BvaRow {
  metric: string
  key: string
  actual: number
  target: number
  variance: number
  attainment: number | null
}
interface Bva {
  period: string
  days_elapsed: number
  total_days: number
  rows: BvaRow[]
  has_budget: boolean
  /** "posted": actual = Room charges on folios (End of Day posts them) */
  basis?: string
  posted_nights?: number
  posted_through?: string | null
  /** sold room nights in the elapsed window, posted or not */
  on_books_nights?: number
  unposted_nights?: number
}
interface Contrib {
  by: string
  total: number
  rows: { label: string; bookings: number; room_nights: number; revenue: number; commission: number; share: number }[]
}

function shiftMonth(period: string, by: number) {
  const [y, m] = period.split("-").map(Number)
  const d = new Date(y, m - 1 + by, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}
/** "2026-12" -> "December 2026" / "ديسمبر 2026" */
const monthLabel = (period: string) =>
  new Date(`${period}-01T00:00:00`).toLocaleDateString(uiDateLocale(undefined), { month: "long", year: "numeric" })
/** "2026-12-05" -> "5 Dec" / "5 ديسمبر" */
const dayLabel = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(uiDateLocale(undefined), { day: "numeric", month: "short" })

/** The metric names kamra.reports.budget_vs_actual sends, by key, so the
 *  label never depends on the server's English wording ("ADR / ARR"). */
const METRIC_LABELS: Record<string, string> = {
  room_revenue: "Room revenue",
  occupancy_pct: "Occupancy %",
  adr: "ADR",
  revpar: "RevPAR",
}

const isPct = (k: string) => k === "occupancy_pct"
const fmt = (k: string, n: number) =>
  isPct(k) ? `${n}%` : `${cur()}${inr(n)}`

function attainTone(a: number | null) {
  if (a === null) return "text-zinc-400"
  if (a >= 100) return "text-emerald-600"
  if (a >= 80) return "text-amber-600"
  return "text-rose-600"
}

// ---------------------------------------------------------------------------

function BudgetVsActual() {
  useUILanguage()
  const property = getCurrentProperty()
  const [period, setPeriod] = useState(() =>
    new Date().toISOString().slice(0, 7),
  )
  const [data, setData] = useState<Bva | null>(null)
  const [edit, setEdit] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    call<Bva>("kamra.reports.budget_vs_actual", { property, period })
      .then((d) => {
        setData(d)
        const dr: Record<string, string> = {}
        for (const r of d.rows) dr[r.key] = r.target ? String(r.target) : ""
        setDraft(dr)
      })
      .catch((e) => setError(serverError(e)))
  }, [property, period])
  useEffect(load, [load])

  const save = () =>
    act(() =>
      call("kamra.reports.save_budget", {
        property,
        period,
        room_revenue_target: Number(draft.room_revenue) || 0,
        occupancy_target: Number(draft.occupancy_pct) || 0,
        adr_target: Number(draft.adr) || 0,
        revpar_target: Number(draft.revpar) || 0,
      }).then(() => setEdit(false)),
    )

  async function act(fn: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
      load()
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex-wrap gap-3">
        <div className="min-w-48 flex-1">
          <CardTitle className="flex items-center gap-2">
            <Target className="size-4 text-brand-600" aria-hidden />{translate("Budget vs Actual")}</CardTitle>
          <p className="mt-0.5 text-xs text-zinc-500">{translate("Month-to-date performance against your targets.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="outline" aria-label={translate("Previous month")} onClick={() => setPeriod((p) => shiftMonth(p, -1))}>
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <span className="min-w-24 text-center text-sm font-medium" aria-live="polite">{monthLabel(period)}</span>
          <Button variant="outline" aria-label={translate("Next month")} onClick={() => setPeriod((p) => shiftMonth(p, 1))}>
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <Button variant="outline" onClick={() => setEdit((e) => !e)}>
            {edit ? translate("Cancel") : data?.has_budget ? translate("Edit targets") : translate("Set targets")}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {error && (
          <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {translate(error)}
          </div>
        )}
        {data && (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={translate("Revenue reports")}>
          <table className="w-full min-w-[28rem] text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-start text-xs font-medium uppercase tracking-wider text-zinc-500">
                <th className="py-2 pe-3 text-start">{translate("Metric")}</th>
                <th className="py-2 pe-3 text-end">{translate("Actual (MTD)")}</th>
                <th className="py-2 pe-3 text-end">{translate("Target")}</th>
                <th className="py-2 pe-3 text-end">{translate("Variance")}</th>
                <th className="py-2 text-end">{translate("Attainment")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              <PagedRows rows={data.rows}>{(r) => (
                <tr key={r.key}>
                  <td className="py-2.5 pe-3 font-medium">{translate(METRIC_LABELS[r.key] ?? r.metric)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">
                    {fmt(r.key, r.actual)}
                  </td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">
                    {edit ? (
                      <input
                        type="number"
                        aria-label={translate("Target for {metric}", { metric: translate(METRIC_LABELS[r.key] ?? r.metric) })}
                        className="w-24 rounded-lg border border-zinc-300 px-2 py-1 text-end text-sm"
                        value={draft[r.key] ?? ""}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, [r.key]: e.target.value }))
                        }
                      />
                    ) : r.target ? (
                      fmt(r.key, r.target)
                    ) : (
                      <span className="text-zinc-300">-</span>
                    )}
                  </td>
                  <td
                    className={
                      "py-2.5 pe-3 text-end tabular-nums " +
                      (r.variance >= 0 ? "text-emerald-600" : "text-rose-600")
                    }
                  >
                    <bdi>{r.target
                      ? (r.variance >= 0 ? "+" : "") + fmt(r.key, r.variance)
                      : "-"}</bdi>
                  </td>
                  <td className="py-2.5 text-end">
                    {r.attainment !== null ? (
                      <span
                        className={
                          "font-semibold tabular-nums " +
                          attainTone(r.attainment)
                        }
                      >
                        {r.attainment}%
                      </span>
                    ) : (
                      <span className="text-zinc-300">-</span>
                    )}
                  </td>
                </tr>
              )}</PagedRows>
            </tbody>
          </table>
          </div>
        )}
        {data && (
          <div className="mt-3 space-y-1 text-xs text-zinc-500">
            <p>{translate("Actual counts room nights posted to folios - End of Day posts each night, so tonight counts after tonight's audit.")}{" "}
              {data.posted_nights
                ? tn(data.posted_nights, "{n} room night posted, through {date}.", "{n} room nights posted, through {date}.", {
                    date: data.posted_through ? dayLabel(data.posted_through) : "-",
                  })
                : translate("No room nights posted this month yet.")}{" "}
              {translate("Occupancy and RevPAR use {elapsed} of {total} days.", {
                elapsed: data.days_elapsed, total: data.total_days,
              })}
            </p>
            {(data.unposted_nights ?? 0) > 0 && (
              <p className="text-amber-700">
                {translate("Sold room nights not posted yet: {pending} of {total} on the books this month. They count once End of Day runs for those dates.", {
                  pending: data.unposted_nights ?? 0, total: data.on_books_nights ?? 0,
                })}
              </p>
            )}
          </div>
        )}
        {edit && (
          <div className="mt-3 flex justify-end">
            <Button disabled={busy} onClick={save}>
              {busy ? translate("Saving...") : translate("Save targets")}
            </Button>
          </div>
        )}
        {data && !data.has_budget && !edit && (
          <p className="mt-3 text-xs text-zinc-500">{translate("No targets set for {month} yet. Choose Set targets to track attainment.", { month: monthLabel(data.period) })}</p>
        )}
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------------

const BY_OPTIONS: { key: string; label: string; column: string }[] = [
  { key: "source", label: "By source", column: "Source" },
  { key: "company", label: "By company", column: "Company" },
  { key: "travel_agent", label: "By travel agent", column: "Travel agent" },
  { key: "channel", label: "By channel", column: "Channel" },
]

/** A booking source as kamra.reports.contribution groups it. "PMS" is
 *  what a booking imported from the previous system carries. */
const sourceLabel = (label: string) =>
  label === "PMS" ? translate("source|PMS") : translate(label)

function Contribution() {
  useUILanguage()
  const property = getCurrentProperty()
  const today = new Date().toISOString().slice(0, 10)
  const monthAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)
  const [from, setFrom] = useState(monthAgo)
  const [to, setTo] = useState(today)
  const [by, setBy] = useState("source")
  const [data, setData] = useState<Contrib | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setError(null)
    call<Contrib>("kamra.reports.contribution", {
      property,
      from_date: from,
      to_date: to,
      by,
    }).then(setData).catch((e) => setError(serverError(e)))
  }, [property, from, to, by])
  useEffect(load, [load])

  return (
    <Card>
      <CardHeader className="flex-wrap gap-3">
        <div className="min-w-48 flex-1">
          <CardTitle>{translate("Contribution analysis")}</CardTitle>
          <p className="mt-0.5 text-xs text-zinc-500">{translate("Who brings the business - revenue and share by channel.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="date"
            className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label={translate("From")}
          />
          <span className="text-xs text-zinc-400">{translate("to")}</span>
          <input
            type="date"
            className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label={translate("To")}
          />
          <select
            className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm"
            value={by}
            onChange={(e) => setBy(e.target.value)}
            aria-label={translate("Group by")}
          >
            {BY_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {translate(o.label)}
              </option>
            ))}
          </select>
        </div>
      </CardHeader>
      <CardContent>
        {error && (
          <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {translate(error)}
          </div>
        )}
        {!data && !error && (
          <p className="py-6 text-center text-sm text-zinc-500">{translate("Loading…")}</p>
        )}
        {data && data.rows.length === 0 && (
          <p className="py-6 text-center text-sm text-zinc-500">{translate("No bookings in this window.")}</p>
        )}
        {data && data.rows.length > 0 && (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={translate("Revenue reports")}>
          <table className="w-full min-w-[34rem] text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-start text-xs font-medium uppercase tracking-wider text-zinc-500">
                <th className="py-2 pe-3 text-start">{translate(BY_OPTIONS.find((o) => o.key === by)?.column ?? "Source")}</th>
                <th className="py-2 pe-3 text-end">{translate("Bookings")}</th>
                <th className="py-2 pe-3 text-end">{translate("Room nights")}</th>
                <th className="py-2 pe-3 text-end">{translate("Revenue ")}{cur()}</th>
                <th className="py-2 pe-3 text-end">{translate("Commission")}</th>
                <th className="py-2 text-end">{translate("Share")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              <PagedRows rows={data.rows}>{(r) => (
                <tr key={r.label}>
                  <td className="py-2.5 pe-3 font-medium">{by === "source" || r.label === "Direct" ? sourceLabel(r.label) : <bdi>{r.label}</bdi>}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{r.bookings}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{r.room_nights}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{inr(r.revenue)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{r.commission ? inr(r.commission) : "-"}</td>
                  <td className="py-2.5 text-end">
                    <div className="flex items-center justify-end gap-2">
                      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-100">
                        <div
                          className="h-full rounded-full bg-brand-600"
                          style={{ width: `${r.share}%` }}
                        />
                      </div>
                      <span className="w-10 text-end tabular-nums">{r.share}%</span>
                    </div>
                  </td>
                </tr>
              )}</PagedRows>
            </tbody>
            <tfoot>
              <tr className="border-t border-zinc-200 font-semibold">
                <td className="py-2 pe-3">{translate("Total")}</td>
                <td />
                <td />
                <td className="py-2 pe-3 text-end tabular-nums">{inr(data.total)}</td>
                <td className="py-2 pe-3 text-end tabular-nums">
                  {inr(data.rows.reduce((s, r) => s + (r.commission || 0), 0))}
                </td>
                <td className="py-2 text-end">100%</td>
              </tr>
            </tfoot>
          </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------------

interface PickupWindow { days: number; bookings: number; room_nights: number; revenue: number }
interface Pickup { as_of: string; windows: PickupWindow[]; last_year: PickupWindow[] | null }

const WINDOW_LABEL: Record<number, string> = { 1: "Today", 7: "Last 7 days", 30: "Last 30 days" }

function PickupCard() {
  useUILanguage()
  const property = getCurrentProperty()
  const [data, setData] = useState<Pickup | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    call<Pickup>("kamra.reports.pickup", { property }).then(setData).catch((e) => setError(serverError(e)))
  }, [property])

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{translate("Pickup")}</CardTitle>
          <p className="mt-0.5 text-xs text-zinc-400">{translate("Room nights and revenue booked recently for stays from today on, next to the same point last year.")}</p>
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="text-sm text-rose-700">{translate(error)}</p>}
        {data && (
          <table className="w-full text-sm max-sm:block max-sm:overflow-x-auto">
            <thead>
              <tr className="border-b border-zinc-200 text-start text-xs font-medium uppercase tracking-wider text-zinc-500">
                <th className="py-2 pe-3">{translate("Booked")}</th>
                <th className="py-2 pe-3 text-end">{translate("Bookings")}</th>
                <th className="py-2 pe-3 text-end">{translate("Room nights")}</th>
                <th className="py-2 pe-3 text-end">{translate("Revenue (before tax)")}</th>
                <th className="py-2 text-end">{translate("Last year")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {data.windows.map((w, i) => {
                const ly = data.last_year?.[i]
                return (
                  <tr key={w.days}>
                    <td className="py-2.5 pe-3 font-medium">{translate(WINDOW_LABEL[w.days])}</td>
                    <td className="py-2.5 pe-3 text-end tabular-nums">{w.bookings}</td>
                    <td className="py-2.5 pe-3 text-end tabular-nums">{w.room_nights}</td>
                    <td className="py-2.5 pe-3 text-end tabular-nums">{cur()}{inr(w.revenue)}</td>
                    <td className="py-2.5 text-end tabular-nums text-zinc-500">
                      {ly ? `${ly.room_nights} / ${cur()}${inr(ly.revenue)}` : "-"}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {data && !data.last_year && (
          <p className="mt-3 text-xs text-zinc-400">{translate("No bookings from a year ago yet, so there is nothing to compare with.")}</p>
        )}
      </CardContent>
    </Card>
  )
}

interface LeadBucket { from_days: number; to_days: number | null; bookings: number; room_nights: number; share: number }
interface Window { bookings: number; average_lead_days: number; buckets: LeadBucket[] }

function bucketLabel(b: LeadBucket) {
  if (b.to_days === 0) return translate("Same day")
  if (b.to_days === null) return translate("{n}+ days", { n: String(b.from_days) })
  return translate("{from}-{to} days", { from: String(b.from_days), to: String(b.to_days) })
}

function BookingWindowCard() {
  useUILanguage()
  const property = getCurrentProperty()
  const today = new Date().toISOString().slice(0, 10)
  const [from, setFrom] = useState(new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10))
  const [to, setTo] = useState(today)
  const [data, setData] = useState<Window | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setError(null)
    call<Window>("kamra.reports.booking_window", { property, from_date: from, to_date: to })
      .then(setData).catch((e) => setError(serverError(e)))
  }, [property, from, to])

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{translate("Booking window")}</CardTitle>
          <p className="mt-0.5 text-xs text-zinc-400">{translate("How far ahead guests book, for stays arriving between these dates.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input type="date" className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm" value={from}
            onChange={(e) => setFrom(e.target.value)} aria-label={translate("From")} />
          <span className="text-xs text-zinc-400">{translate("to")}</span>
          <input type="date" className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm" value={to}
            onChange={(e) => setTo(e.target.value)} aria-label={translate("To")} />
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="text-sm text-rose-700">{translate(error)}</p>}
        {data && data.bookings === 0 && (
          <p className="py-6 text-center text-sm text-zinc-400">{translate("No bookings in this window.")}</p>
        )}
        {data && data.bookings > 0 && (
          <>
            <p className="mb-2 text-sm text-zinc-600">{translate("On average, guests book {n} days ahead.", { n: String(data.average_lead_days) })}</p>
            <table className="w-full text-sm max-sm:block max-sm:overflow-x-auto">
              <thead>
                <tr className="border-b border-zinc-200 text-start text-xs font-medium uppercase tracking-wider text-zinc-500">
                  <th className="py-2 pe-3">{translate("Booked ahead")}</th>
                  <th className="py-2 pe-3 text-end">{translate("Bookings")}</th>
                  <th className="py-2 pe-3 text-end">{translate("Room nights")}</th>
                  <th className="py-2 text-end">{translate("Share")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {data.buckets.map((b) => (
                  <tr key={b.from_days}>
                    <td className="py-2.5 pe-3 font-medium">{bucketLabel(b)}</td>
                    <td className="py-2.5 pe-3 text-end tabular-nums">{b.bookings}</td>
                    <td className="py-2.5 pe-3 text-end tabular-nums">{b.room_nights}</td>
                    <td className="py-2.5 text-end">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-100">
                          <div className="h-full rounded-full bg-brand-600" style={{ width: `${b.share}%` }} />
                        </div>
                        <span className="w-10 text-end tabular-nums">{b.share}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </CardContent>
    </Card>
  )
}

export default function RevenueReports() {
  useUILanguage()
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">{translate("Revenue Reports")}</h1>
        <p className="mt-0.5 text-sm text-zinc-500">{translate("Targets vs performance, and where the business comes from.")}</p>
      </header>
      <BudgetVsActual />
      <PickupCard />
      <BookingWindowCard />
      <Contribution />
    </div>
  )
}
