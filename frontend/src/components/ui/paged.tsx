import { Children, isValidElement, useEffect, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "../../lib/utils"
import { useT } from "../../lib/i18n"

/** Rows on one page of a list that fills a screen. A card on a dashboard uses CARD_PAGE. */
export const LIST_PAGE = 15
export const CARD_PAGE = 6

/** The numbers to offer: first, last and the ones around the current page; null is a gap. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  if (pages <= 5) return Array.from({ length: pages }, (_, i) => i)
  const near = [0, page - 1, page, page + 1, pages - 1].filter((n) => n >= 0 && n < pages)
  const out: (number | null)[] = []
  for (const n of [...new Set(near)]) {
    const last = out[out.length - 1]
    if (typeof last === "number" && n - last === 2) out.push(last + 1)
    else if (typeof last === "number" && n - last > 2) out.push(null)
    out.push(n)
  }
  return out
}

const step = "inline-flex size-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 disabled:cursor-default disabled:opacity-40"

/** "1-15 of 74" and the page buttons. Nothing when everything fits on one page.
 *  A list the server pages passes `more` (is there a next page?) in place of `total`. */
export function Pager({ page, size, shown, total, more, onPage, className, children }: {
  page: number; size: number; onPage: (page: number) => void; className?: string
  total?: number; shown?: number; more?: boolean
  /** Extra controls at the start (rows per page). */
  children?: ReactNode
}) {
  const { t } = useT()
  const pages = total == null ? page + (more ? 2 : 1) : Math.ceil(total / size)
  if (pages <= 1 && !children) return null
  const a = page * size + 1
  return (
    <nav aria-label={t("Pages")}
      className={cn("flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 print:hidden", className)}>
      <span className="flex items-center gap-3 whitespace-nowrap tabular-nums">
        <span aria-live="polite">
          {total == null ? <bdi dir="ltr">{a}-{a + (shown ?? size) - 1}</bdi>
            : t("{a}-{b} of {n}", { a, b: Math.min(total, a + size - 1), n: total })}
        </span>
        {children}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <button type="button" className={step} disabled={page === 0} onClick={() => onPage(page - 1)}
            aria-label={t("Previous page")}><ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden /></button>
          {total == null
            ? <span className="px-1.5 tabular-nums">{t("Page {n}", { n: page + 1 })}</span>
            : pageNumbers(page, pages).map((n, i) => n === null
              ? <span key={`gap${i}`} className="px-0.5" aria-hidden>…</span>
              : (
                <button key={n} type="button" onClick={() => onPage(n)} aria-label={t("Page {n}", { n: n + 1 })}
                  aria-current={n === page ? "page" : undefined}
                  className={cn("h-8 min-w-8 rounded-md px-1.5 font-medium tabular-nums",
                    n === page ? "bg-brand-600 text-white" : "text-zinc-600 hover:bg-zinc-100")}>
                  {n + 1}
                </button>
              ))}
          <button type="button" className={step} disabled={page >= pages - 1} onClick={() => onPage(page + 1)}
            aria-label={t("Next page")}><ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden /></button>
        </div>
      )}
    </nav>
  )
}

/** The page of `rows` to draw. `first` identifies the first row: when it changes
 *  (a search, a filter, another tab) the list starts again at page 1; acting on a
 *  row keeps the page. While printing, `view` is every row. */
export function usePaged<R>(rows: readonly R[], size = LIST_PAGE, first?: string | number | null) {
  const [at, setAt] = useState(0)
  const [printing, setPrinting] = useState(false)
  useEffect(() => setAt(0), [first, size])
  useEffect(() => {
    // flushSync: the browser takes the page for paper as soon as this returns
    const on = () => flushSync(() => setPrinting(true)), off = () => setPrinting(false)
    window.addEventListener("beforeprint", on)
    window.addEventListener("afterprint", off)
    return () => { window.removeEventListener("beforeprint", on); window.removeEventListener("afterprint", off) }
  }, [])
  const page = Math.max(0, Math.min(at, Math.ceil(rows.length / size) - 1))
  const from = printing ? 0 : page * size
  return { view: printing ? rows : rows.slice(from, from + size), from, page, setPage: setAt }
}

/** How many columns a drawn <tr> fills. */
function columnsOf(row: ReactNode): number {
  if (!isValidElement<{ children?: ReactNode }>(row) || row.type !== "tr") return 1
  return Children.toArray(row.props.children).reduce<number>((n, cell) =>
    n + (isValidElement<{ colSpan?: number }>(cell) ? Number(cell.props.colSpan ?? 1) : 0), 0)
}

/** rows.map(...) one page at a time, with the page buttons as the last row:
 *  <tbody><PagedRows rows={rows}>{(r) => <tr key={r.name}>…</tr>}</PagedRows></tbody>
 *  `as` is what one row is. Work out totals from the full `rows`, never from a page. */
export function PagedRows<R>({ rows, size = LIST_PAGE, as = "tr", children }: {
  rows: readonly R[]
  size?: number
  as?: "tr" | "li" | "div"
  /** Draws one row; `i` counts from the start of the whole list. */
  children: (row: R, i: number) => ReactNode
}) {
  const head = rows.length > size ? children(rows[0], 0) : null
  const { view, from, page, setPage } = usePaged(rows, size, isValidElement(head) ? head.key : null)
  const pager = <Pager page={page} size={size} total={rows.length} onPage={setPage} />
  return (
    <>
      {view.map((r, i) => children(r, from + i))}
      {rows.length <= size ? null
        : as === "tr" ? <tr className="print:hidden"><td colSpan={columnsOf(head)} className="px-3 py-2.5"><div className="sticky start-3 max-w-[calc(100vw-4rem)]">{pager}</div></td></tr>
          : as === "li" ? <li className="col-span-full py-2.5 print:hidden">{pager}</li>
            : <div className="col-span-full py-2.5 print:hidden">{pager}</div>}
    </>
  )
}
