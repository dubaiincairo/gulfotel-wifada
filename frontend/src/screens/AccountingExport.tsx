import { useCallback, useEffect, useState } from "react"
import { Download, FileSpreadsheet } from "lucide-react"

import { call, getCurrentProperty } from "../lib/api"
import { serverError } from "../lib/resource"
import { Button } from "../components/ui/button"
import { Card, CardContent, CardHeader } from "../components/ui/card"
import { fmtMoney, calcDigits } from "../lib/money"
import { t as translate, useUILanguage } from "../lib/i18n"
import { fmtDay } from "../components/financeDates"
import { downloadCsv } from "../lib/csv"

type Row = Record<string, unknown>
type Line = Record<string, unknown>

interface ExportData {
  rows: Row[]
  components: string[]
  tax_label: string
  tax_id_label: string
  currency: string
  totals: { invoices: number; taxable: number; total_tax: number; grand_total: number }
}

/** A column in a tool's import file: the header the tool expects (the file
 *  keeps it in English so the import maps it), how to pull the value, and
 *  optionally how the on-screen preview names and shows it. */
type Col = { header: string; pick: (r: Row, d: ExportData) => string; label?: string; show?: (r: Row) => string }

// the preview speaks the screen's language; the file stays as the tool wants it
const showDate = (r: Row) => fmtDay(r.date)
const showItem = (r: Row) => String(r.item ?? "").split(", ").filter(Boolean).map((h) => translate(h)).join(" · ")
const taxName = (d: ExportData) => translate(d.tax_label)

const money = (v: unknown) => String(Number(v ?? 0).toFixed(calcDigits()))
const compHeader = (c: string) => c.toUpperCase()

/** Item-level formats (generic, Zoho) get one row per invoice line group -
 *  each service code (SAC/HSN), GL code and tax rate on the invoice - so a bill with
 *  a room, a dinner and a laundry bag exports three codes, not the room's
 *  code three times. Voucher-level formats (Tally, ERPNext) keep one row per
 *  invoice. */
const ITEM_LEVEL = new Set(["generic", "zoho"])

function rowsFor(format: string, d: ExportData): Row[] {
  if (!ITEM_LEVEL.has(format)) return d.rows
  return d.rows.flatMap((r) => {
    const lines = (r.lines as Line[] | undefined) ?? []
    return lines.length
      ? lines.map((l) => {
          const out: Row = {
            ...r,
            item: String(l.description ?? ""),
            service_code: String(l.service_code ?? ""),
            gl_code: String(l.gl_code ?? ""),
            rate: Number(l.rate ?? 0),
            taxable: Number(l.taxable ?? 0),
            total_tax: Number(l.total_tax ?? 0),
            line_total: Number(l.total ?? 0),
          }
          for (const c of d.components) out[c] = Number(l[c] ?? 0)
          return out
        })
      : [{ ...r, item: "", rate: "", line_total: r.grand_total }]
  })
}

/** Per-tool column layouts over the same rows. Tax columns come from the
 *  localization pack (CGST/SGST for India, TAX elsewhere). */
function columnsFor(format: string, d: ExportData): Col[] {
  const taxCols: Col[] = d.components.map((c) => ({
    header: compHeader(c),
    label: translate(compHeader(c)),
    pick: (r) => money(r[c]),
  }))
  if (format === "zoho")
    return [
      { header: "Invoice Number", pick: (r) => String(r.invoice_number) },
      { header: "Invoice Date", pick: (r) => String(r.date), show: showDate },
      { header: "Customer Name", pick: (r) => String(r.party) },
      { header: "GST Identification Number (GSTIN)", label: translate(d.tax_id_label), pick: (r) => String(r.party_tax_id) },
      { header: "Place of Supply", pick: (r) => String(r.place_of_supply) },
      { header: "Item Name", pick: (r) => String(r.item ?? ""), show: showItem },
      { header: "HSN/SAC", label: translate("Service code"), pick: (r) => String(r.service_code) },
      { header: "Item Tax %", pick: (r) => String(r.rate ?? "") },
      { header: "Item Total", pick: (r) => money(r.taxable) },
      ...taxCols,
      { header: "Total", pick: (r) => money(r.grand_total) },
    ]
  if (format === "erpnext")
    return [
      { header: "Invoice No (name)", label: translate("Invoice Number"), pick: (r) => String(r.invoice_number) },
      { header: "Date (posting_date)", label: translate("Date"), pick: (r) => String(r.date), show: showDate },
      { header: "Customer (customer)", label: translate("Customer"), pick: (r) => String(r.party) },
      { header: "Tax Id", label: translate(d.tax_id_label), pick: (r) => String(r.party_tax_id) },
      { header: "Place of Supply", pick: (r) => String(r.place_of_supply) },
      { header: "Net Total (net_total)", label: translate("Taxable"), pick: (r) => money(r.taxable) },
      { header: "Total Taxes (total_taxes_and_charges)", label: translate("{tax} total", { tax: taxName(d) }), pick: (r) => money(r.total_tax) },
      { header: "Grand Total (grand_total)", label: translate("Grand total"), pick: (r) => money(r.grand_total) },
    ]
  if (format === "tally")
    return [
      { header: "Voucher Type", pick: () => "Sales", show: () => translate("Sales") },
      { header: "Voucher No", pick: (r) => String(r.invoice_number) },
      { header: "Date", pick: (r) => String(r.date), show: showDate },
      { header: "Party Ledger", label: translate("Customer"), pick: (r) => String(r.party) },
      { header: "GSTIN", label: translate(d.tax_id_label), pick: (r) => String(r.party_tax_id) },
      { header: "Sales Ledger Amount", pick: (r) => money(r.taxable) },
      ...taxCols.map((c) => ({ header: c.header + " Ledger", label: c.label, pick: c.pick })),
      { header: "Invoice Amount", pick: (r) => money(r.grand_total) },
    ]
  // generic
  return [
    { header: "Invoice", pick: (r) => String(r.invoice_number) },
    { header: "Date", pick: (r) => String(r.date), show: showDate },
    { header: "Party", label: translate("Customer"), pick: (r) => String(r.party) },
    { header: d.tax_id_label, label: translate(d.tax_id_label), pick: (r) => String(r.party_tax_id) },
    { header: "Place of Supply", pick: (r) => String(r.place_of_supply) },
    { header: "Item", pick: (r) => String(r.item ?? ""), show: showItem },
    { header: "SAC/HSN", label: translate("Service code"), pick: (r) => String(r.service_code) },
    { header: "GL Code", label: translate("Account code"), pick: (r) => String(r.gl_code ?? "") },
    { header: `${d.tax_label} %`, label: translate("{v0} rate %", { v0: taxName(d) }), pick: (r) => String(r.rate ?? "") },
    { header: "Taxable", pick: (r) => money(r.taxable) },
    ...taxCols,
    { header: `${d.tax_label} Total`, label: translate("{tax} total", { tax: taxName(d) }), pick: (r) => money(r.total_tax) },
    { header: "Line Total", pick: (r) => money(r.line_total) },
    { header: "Invoice Total", pick: (r) => money(r.grand_total) },
  ]
}

const FORMATS = [
  { key: "generic", label: "Generic CSV" },
  // product names: the options keep them as their makers spell them
  { key: "tally", label: "Tally" },
  { key: "zoho", label: "Zoho Books" },
  { key: "erpnext", label: "ERPNext" },
]

export default function AccountingExport() {
  useUILanguage()
  const property = getCurrentProperty()
  // the hotel's calendar day; toISOString() is UTC's and lags Riyadh until 03:00
  const isoDay = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  const today = isoDay(new Date())
  const monthAgo = isoDay(new Date(Date.now() - 30 * 864e5))
  const [from, setFrom] = useState(monthAgo)
  const [to, setTo] = useState(today)
  const [format, setFormat] = useState("generic")
  const [data, setData] = useState<ExportData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    call<ExportData>("kamra.accounting.export_invoices", {
      property,
      from_date: from,
      to_date: to,
    })
      .then((r) => { setData(r); setError(null) })
      .catch((e) => setError(serverError(e)))
  }, [property, from, to])
  useEffect(load, [load])

  function download() {
    if (!data) return
    const cols = columnsFor(format, data)
    downloadCsv(
      `invoices-${format}-${from}-to-${to}`,
      cols.map((c) => c.header),
      rowsFor(format, data).map((r) => cols.map((c) => c.pick(r, data))),
    )
  }

  const cols = data ? columnsFor(format, data) : []
  const shown = data ? rowsFor(format, data) : []

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center gap-2">
        <FileSpreadsheet className="size-5 text-brand-600" aria-hidden />
        <h1 className="text-xl font-semibold tracking-tight">{translate("Accounting Export")}</h1>
        <p className="ms-2 text-sm text-zinc-500">{translate("Closed invoices, ready to import into your books.")}</p>
      </header>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
              aria-label={translate("From")}
            />
            <span className="text-xs text-zinc-400" aria-hidden>{translate("to")}</span>
            <input
              type="date"
              className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
              aria-label={translate("To")}
            />
            <select
              className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              aria-label={translate("Format")}
            >
              {FORMATS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.key === "generic" ? translate(f.label) : f.label}
                </option>
              ))}
            </select>
          </div>
          <Button disabled={!data || data.rows.length === 0} onClick={download}>
            <Download className="size-4" aria-hidden />{translate("Download CSV")}</Button>
        </CardHeader>
        <CardContent>
          {error && (
            <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {translate(error)}
            </div>
          )}
          {!data && !error ? <p className="py-6 text-center text-sm text-zinc-400">{translate("Loading…")}</p> : null}
          {data && (
            <>
              <p className="mb-3 text-sm text-zinc-500">
                {translate("Invoices: {n} · taxable {a} · {tax} {b} · total {c}", {
                  n: data.totals.invoices, a: fmtMoney(data.totals.taxable), tax: taxName(data),
                  b: fmtMoney(data.totals.total_tax), c: fmtMoney(data.totals.grand_total),
                })}
              </p>
              <p className="mb-3 text-xs text-zinc-400">{translate("The file keeps the column names your accounting software expects, in English.")}</p>
              {data.rows.length === 0 ? (
                <p className="py-6 text-center text-sm text-zinc-400">{translate("No closed invoices in this window.")}</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-zinc-200" tabIndex={0} role="region" aria-label={translate("Preview")}>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-zinc-200 bg-zinc-50 text-start text-xs font-medium uppercase tracking-wider text-zinc-500">
                        {cols.map((c) => (
                          <th key={c.header} className="whitespace-nowrap px-3 py-2 text-start">
                            {c.label ?? translate(c.header)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {shown.slice(0, 12).map((r, i) => (
                        <tr key={i}>
                          {cols.map((c) => (
                            <td
                              key={c.header}
                              className="whitespace-nowrap px-3 py-2"
                            >
                              {c.show ? c.show(r) : c.pick(r, data)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {shown.length > 12 && (
                    <p className="px-3 py-2 text-xs text-zinc-400">{translate("Showing 12 of {n} rows. Download the file for all of them.", { n: shown.length })}</p>
                  )}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
