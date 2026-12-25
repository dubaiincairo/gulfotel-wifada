
import { useCallback, useEffect, useState } from "react"
import { MoonStar } from "lucide-react"
import { Link, useNavigate } from "react-router-dom"
import { call, getCurrentProperty } from "../lib/api"
import { listResource, serverError, type Row } from "../lib/resource"
import { auditHistory, type RunRow } from "../lib/eod"
import { Badge } from "../components/ui/badge"
import { Button } from "../components/ui/button"
import { cur, fmtMoney, moneyLocale, fmtAmount } from "../lib/money"
import { DataTable } from "../components/ui/data-table"
import { useT, t as translate, uiDateLocale } from "../lib/i18n"
import { HouseAccountsCard } from "../components/DeskExtras"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../components/ui/card"
import { PagedRows } from "../components/ui/paged"

const inr = (n: unknown) =>
  fmtAmount(n ?? 0)

const fmtDate = (d: unknown) =>
  d
    ? new Date(String(d) + "T00:00:00").toLocaleDateString(uiDateLocale(moneyLocale()), {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "-"
const fmtWhen = (d: unknown) =>
  d
    ? new Date(String(d).replace(" ", "T").slice(0, 19)).toLocaleString(
        uiDateLocale(moneyLocale()),
        { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" },
      )
    : ""

type GuestOwing = {
  folio: string; guest_name: string; balance: number; reservation: string
  status: string; check_in_date: string; check_out_date: string
}

export default function Billing() {
  const { t, tn } = useT()
  // null while loading: an empty list is "no folios yet", not "still asking"
  const [folios, setFolios] = useState<Row[] | null>(null)
  const [foliosErr, setFoliosErr] = useState<string | null>(null)
  const [auditRuns, setAuditRuns] = useState<RunRow[]>([])
  const [owing, setOwing] = useState<GuestOwing[]>([])
  const navigate = useNavigate()

  const load = useCallback(() => {
    listResource("Folio", {
      fields: [
        "name", "guest_name", "reservation", "status", "invoice_number",
        "grand_total", "payments_total", "balance",
      ],
      filters: [["property", "=", getCurrentProperty()]],
      orderBy: "modified desc",
    })
      .then((r) => { setFolios(r); setFoliosErr(null) })
      .catch((e) => { setFolios([]); setFoliosErr(serverError(e)) })
    // departed guests who still owe: the desk chases these, not credit control
    call<GuestOwing[]>("kamra.receivables.guests_owing", { property: getCurrentProperty() })
      .then(setOwing).catch(() => setOwing([]))
    auditHistory(getCurrentProperty(), 8)
      .then(setAuditRuns)
      .catch(() => setAuditRuns([]))
  }, [])

  useEffect(load, [load])

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className={auditRuns.length > 0 ? "gap-4" : "gap-4 pb-4"}>
          <div className="min-w-0">
            <CardTitle>{t("Night Audit")}</CardTitle>
            <p className="mt-0.5 text-xs text-zinc-400">
              {t("Clear what is open, post room and tax, roll the business date and print the audit pack. Runs automatically every night at the time set in Settings.")}
            </p>
          </div>
          <Button className="shrink-0" onClick={() => navigate(`/end-of-day/${encodeURIComponent(getCurrentProperty())}`)}>
            <MoonStar className="size-4" aria-hidden />
            {t("Open Night Audit")}
          </Button>
        </CardHeader>
        {auditRuns.length > 0 && (
          <CardContent className="mt-4 border-t border-zinc-100 pt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                {t("Recent runs")}
              </span>
              <button type="button" className="text-xs text-brand-700 hover:underline" onClick={() => navigate("/end-of-day")}>
                {t("All audits")}
              </button>
            </div>
            <ul className="divide-y divide-zinc-100 text-sm">
              <PagedRows rows={auditRuns} as="li" size={6}>{(r) => (
                <li
                  key={r.name}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-1.5"
                >
                  <span className="w-28 whitespace-nowrap font-medium">
                    {fmtDate(r.business_date)}
                  </span>
                  <span className="flex-1 text-zinc-500">
                    {tn(Number(r.room_charges_posted) || 0, "{n} night", "{n} nights")}
                    {" · "}<bdi>{cur()}{inr(r.amount_posted)}</bdi>{" · "}
                    {tn(Number(r.folios_opened) || 0, "{n} folio", "{n} folios")}
                    {" · "}
                    {tn(Number(r.no_shows_flagged) || 0, "{n} no-show", "{n} no-shows")}
                    {Number(r.late_arrivals_held) > 0 &&
                      ` · ${tn(Number(r.late_arrivals_held), "{n} late arrival held", "{n} late arrivals held")}`}
                    {Number(r.exceptions) > 0 &&
                      ` · ${tn(Number(r.exceptions), "{n} exception", "{n} exceptions")}`}
                  </span>
                  <span className="text-xs text-zinc-400">
                    {t("ran {when}", { when: fmtWhen(r.creation) })}
                  </span>
                  {r.has_pack ? (
                    <button
                      type="button"
                      className="text-xs text-brand-700 hover:underline"
                      onClick={() => navigate(`/end-of-day/pack/${encodeURIComponent(r.name)}`)}
                    >
                      {t("View audit pack")}
                    </button>
                  ) : (
                    <span className="text-xs text-zinc-300">{t("No pack")}</span>
                  )}
                </li>
              )}</PagedRows>
            </ul>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader className="gap-4 pb-4">
          <div className="min-w-0">
            <CardTitle>{t("Cashier till")}</CardTitle>
            <p className="mt-0.5 text-xs text-zinc-400">
              {t("Open your till, reconcile cash and close the session under Finance → Cashier. Collections live there now.")}
            </p>
          </div>
          <Button variant="outline" className="shrink-0" onClick={() => navigate("/cashier")}>
            {t("Open My Till")}
          </Button>
        </CardHeader>
      </Card>

      {owing.length ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("Guests left owing")}</CardTitle>
              <p className="mt-0.5 text-xs text-zinc-400">{t("Departed stays with a balance. Open the folio to take the payment or move it to a company.")}</p>
            </div>
          </CardHeader>
          <CardContent>
            <DataTable<GuestOwing>
              id="billing.guests_owing" exportName="guests-left-owing" rows={owing} rowKey={(g) => g.folio}
              onRowClick={(g) => navigate(`/billing/${encodeURIComponent(g.folio)}`)}
              columns={[
                { key: "guest_name", label: t("Guest"), render: (g) => <span className="font-medium">{g.guest_name}</span> },
                { key: "reservation", label: t("Booking"), render: (g) => <span className="font-mono text-xs">{g.reservation}</span> },
                { key: "check_in_date", label: t("Stay"), render: (g) => (
                  <span className="whitespace-nowrap text-xs text-zinc-500">
                    {fmtDate(g.check_in_date)} <span aria-hidden className="inline-block rtl:-scale-x-100">→</span> {fmtDate(g.check_out_date)}
                  </span>) },
                { key: "status", label: t("Status"), render: (g) => <span className="text-xs">{t(g.status)}</span> },
                { key: "balance", label: t("Owed"), align: "right", render: (g) => <span className="font-medium">{fmtMoney(g.balance)}</span> },
              ]}
            />
          </CardContent>
        </Card>
      ) : null}

      <HouseAccountsCard />

      <Card>
        <CardHeader>
          <CardTitle>{t("Folios")}</CardTitle>
          <span className="text-xs text-zinc-400">
            {t("Click a folio to post charges, settle and print the tax invoice")}
          </span>
        </CardHeader>
        <CardContent>
          {foliosErr ? (
            <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {translate(foliosErr)}{" "}
              <button type="button" className="font-medium underline" onClick={load}>{t("Try again")}</button>
            </p>
          ) : null}
          {/* focusable so a keyboard can scroll it on a phone */}
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t("Folios")}>
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-start text-xs font-medium uppercase tracking-wider text-zinc-500">
                  <th className="py-2 pe-4 text-start">{t("Folio no.")}</th>
                  <th className="py-2 pe-4 text-start">{t("Guest")}</th>
                  <th className="py-2 pe-4 text-start">{t("Status")}</th>
                  <th className="py-2 pe-4 text-start">{t("Tax invoice no.")}</th>
                  <th className="py-2 pe-4 text-end">{t("Total {cur}", { cur: cur() })}</th>
                  <th className="py-2 pe-4 text-end">{t("Paid {cur}", { cur: cur() })}</th>
                  <th className="py-2 text-end">{t("Balance {cur}", { cur: cur() })}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {folios === null && !foliosErr && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-zinc-400">{t("Loading…")}</td>
                  </tr>
                )}
                <PagedRows rows={folios ?? []}>{(f) => (
                  <tr
                    key={f.name}
                    className="cursor-pointer hover:bg-zinc-50"
                    onClick={() => navigate(`/billing/${encodeURIComponent(f.name)}`)}
                  >
                    <td className="whitespace-nowrap py-2.5 pe-4 font-medium">
                      <Link to={`/billing/${encodeURIComponent(String(f.name))}`} className="hover:underline"
                        onClick={(e) => e.stopPropagation()}>{String(f.name)}</Link>
                    </td>
                    <td className="py-2.5 pe-4"><bdi>{String(f.guest_name ?? "-")}</bdi></td>
                    <td className="py-2.5 pe-4">
                      <Badge tone={f.status === "Open" ? "amber" : "green"}>
                        {t(String(f.status))}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pe-4 text-zinc-500">
                      {String(f.invoice_number ?? "-")}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pe-4 text-end tabular-nums">{cur()}{inr(f.grand_total)}</td>
                    <td className="whitespace-nowrap py-2.5 pe-4 text-end tabular-nums">{cur()}{inr(f.payments_total)}</td>
                    <td className="whitespace-nowrap py-2.5 text-end font-medium tabular-nums">
                      {Number(f.balance) > 0 ? (
                        <span className="text-amber-600">{cur()}{inr(f.balance)}</span>
                      ) : Number(f.balance) < 0 ? (
                        /* paid ahead of the charges: money held for the guest */
                        <span className="text-emerald-700" title={t("Paid more than charged so far: the guest's advance")}>
                          {t("{v} credit", { v: `${cur()}${inr(-Number(f.balance))}` })}
                        </span>
                      ) : (
                        <span className="text-emerald-700">{cur()}{inr(0)}</span>
                      )}
                    </td>
                  </tr>
                )}</PagedRows>
                {folios !== null && folios.length === 0 && !foliosErr && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-zinc-400">
                      {t("No folios yet - they open automatically at check-in.")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
