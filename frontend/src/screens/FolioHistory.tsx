import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { call, getCurrentProperty } from "../lib/api"
import { serverError } from "../lib/resource"
import { Button } from "../components/ui/button"
import { Badge } from "../components/ui/badge"
import { fmtAmount } from "../lib/money"
import { t as translate, useUILanguage } from "../lib/i18n"
import { fmtDay } from "../components/financeDates"
import { PagedRows } from "../components/ui/paged"

const BATCH_PRINT = false

const inr = (n: unknown) =>
  fmtAmount(n ?? 0)

type FolioRow = {
  name: string
  guest_name: string
  reservation: string
  status: string
  invoice_number?: string
  grand_total: number
  balance: number
  closed_on?: string
  reprints: number
}

export default function FolioHistory() {
  useUILanguage()
  const [q, setQ] = useState("")
  const [status, setStatus] = useState("")
  const [fromDate, setFromDate] = useState("") // closed on, "" = any day
  const [toDate, setToDate] = useState("")
  const [rows, setRows] = useState<FolioRow[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const out = await call<{ folios: FolioRow[] }>(
        "kamra.ledger.folio_history",
        {
          property: getCurrentProperty(),
          query: q || undefined,
          status: status || undefined,
          from_date: fromDate || undefined,
          to_date: (fromDate && toDate) || undefined,
        },
      )
      setRows(out.folios)
      setErr(null)
    } catch (e) {
      setRows((cur) => cur ?? [])
      setErr(serverError(e))
    }
  }, [q, status, fromDate, toDate])

  useEffect(() => {
    void load()
  }, [load])

  const toggle = (name: string) =>
    setSelected((s) =>
      s.includes(name) ? s.filter((x) => x !== name) : [...s, name],
    )

  const batchPrint = async () => {
    setBusy(true)
    try {
      await call("kamra.ledger.batch_print_folios", {
        folios: JSON.stringify(selected),
      })
      await load()
      setSelected([])
    } catch (e) {
      setErr(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-400">{translate("Billing")}</p>
          <h1 className="text-2xl font-semibold">{translate("Folio History")}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm"
            placeholder={translate("Search guest / invoice")}
            aria-label={translate("Search guest / invoice")}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <select
            className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm"
            aria-label={translate("Folio status")}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">{translate("All")}</option>
            <option value="Open">{translate("Open")}</option>
            <option value="Closed">{translate("Closed")}</option>
          </select>
          <label className="flex items-center gap-1 text-xs text-zinc-500">
            {translate("Closed from")}
            <input
              type="date"
              className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-1 text-xs text-zinc-500">
            {translate("To")}
            <input
              type="date"
              className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm"
              value={toDate}
              min={fromDate || undefined}
              disabled={!fromDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </label>
          {/* Batch print only logged reprints - nothing was printed. Hidden
              until a real multi-folio print exists; open a folio to print it. */}
          {BATCH_PRINT && (
            <Button
              variant="outline"
              disabled={!selected.length || busy}
              onClick={() => void batchPrint()}
            >{translate("Batch print ({n})", { n: selected.length })}
            </Button>
          )}
        </div>
      </div>
      {err ? <p className="text-sm text-rose-600">{translate(err)}</p> : null}
      <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white" tabIndex={0} role="region" aria-label={translate("Folio History")}>
        <table className="w-full min-w-[44rem] text-start text-sm">
          <thead className="border-b text-xs uppercase text-zinc-400">
            <tr>
              <th className="px-3 py-2"><span className="sr-only">{translate("Select")}</span></th>
              <th className="px-3 py-2 text-start">{translate("Guest")}</th>
              <th className="px-3 py-2 text-start">{translate("Invoice")}</th>
              <th className="px-3 py-2 text-start">{translate("Status")}</th>
              <th className="px-3 py-2 text-start">{translate("Closed on")}</th>
              <th className="px-3 py-2 text-end">{translate("Total")}</th>
              <th className="px-3 py-2 text-end">{translate("Balance")}</th>
              <th className="px-3 py-2 text-end">{translate("Reprints")}</th>
            </tr>
          </thead>
          <tbody>
            {rows === null ? (
              <tr><td colSpan={8} className="px-3 py-8 text-center text-zinc-400">{translate("Loading…")}</td></tr>
            ) : !rows.length && !err ? (
              <tr><td colSpan={8} className="px-3 py-8 text-center text-zinc-400">{translate("No folios found.")}</td></tr>
            ) : null}
            <PagedRows rows={rows ?? []}>{(r) => (
              <tr key={r.name} className="border-t border-zinc-50">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    checked={selected.includes(r.name)}
                    aria-label={translate("Select {v0}", { v0: r.invoice_number || r.name })}
                    className="size-4"
                    onChange={() => toggle(r.name)}
                  />
                </td>
                <td className="px-3 py-2">
                  <Link
                    to={`/billing/${encodeURIComponent(r.name)}`}
                    className="font-medium text-brand-700 hover:underline"
                  >
                    <bdi>{r.guest_name || r.name}</bdi>
                  </Link>
                  <div className="text-xs text-zinc-400">{r.reservation}</div>
                </td>
                <td className="px-3 py-2 font-mono text-xs">
                  {r.invoice_number || "-"}
                </td>
                <td className="px-3 py-2">
                  <Badge tone={r.status === "Open" ? "green" : "zinc"}>
                    {translate(r.status)}
                  </Badge>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-zinc-500">{r.closed_on ? fmtDay(r.closed_on) : "-"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">{inr(r.grand_total)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">{inr(r.balance)}</td>
                <td className="px-3 py-2 text-end tabular-nums">{r.reprints}</td>
              </tr>
            )}</PagedRows>
          </tbody>
        </table>
      </div>
    </div>
  )
}
