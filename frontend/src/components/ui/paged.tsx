import { Children, isValidElement, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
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

let settled = 0

/** Turning a page must not move the screen: a shorter last page keeps the height
 *  of the page before it (the buttons stay under the pointer, the cards below and
 *  beside stay put) and a table keeps its column widths. Nothing is measured until
 *  a page is turned; a new search, another page size or a resize starts afresh. */
function useSteadySize(page: number, pages: number, key: string) {
  const nav = useRef<HTMLElement>(null)
  const kept = useRef({ key, height: 0, page: 0, widths: null as number[] | null })
  const [fill, setFill] = useState(0)

  const parts = () => {
    const el = nav.current
    // inside a list the buttons are its last row; elsewhere they follow it
    const list = el?.closest<HTMLElement>("[data-pager]")?.parentElement ?? el?.parentElement
    if (!el || !list) return null
    const table = el.closest("table") ?? list.querySelector("table")
    return { list, heads: Array.from(table?.tHead?.rows[0]?.cells ?? []),
      height: el.getBoundingClientRect().top - list.getBoundingClientRect().top }
  }
  const release = () => {
    if (kept.current.widths) parts()?.heads.forEach((th) => { th.style.width = "" })
    kept.current.height = 0
    kept.current.widths = null
  }

  useLayoutEffect(() => {
    const k = kept.current
    if (pages <= 1 || (k.key !== key && page === 0)) release()
    k.key = key
    // hold the whole page's height while measuring: were it shorter for an
    // instant, the browser would pull a reader near the bottom upwards
    const root = document.documentElement
    if (k.height) root.style.minHeight = `${k.page}px`
    const p = parts()
    if (!p || !k.height) { root.style.minHeight = ""; return setFill(0) }
    if (k.widths?.length === p.heads.length) p.heads.forEach((th, i) => { th.style.width = `${k.widths![i]}px` })
    // one column (a phone): nothing sits beside the list, so at most one screen of space
    const most = window.innerWidth >= 1024 ? k.height : Math.min(k.height, window.innerHeight * 0.7)
    const short = most - p.height
    const want = short > 8 ? Math.round(short) : 0
    if (want === fill) root.style.minHeight = "" // the space is in place
    else setFill(want)
  })

  useEffect(() => {
    let width = window.innerWidth
    const on = () => {
      if (window.innerWidth === width) return // a phone hiding its address bar
      width = window.innerWidth
      release()
      setFill(0)
    }
    window.addEventListener("resize", on)
    return () => window.removeEventListener("resize", on)
  }, [])

  /** Call just before the page changes. */
  const keep = () => {
    const p = parts()
    if (!p) return
    // the browser scrolls by itself when what it "anchors" to moves; not while a page turns
    const root = document.documentElement
    root.style.overflowAnchor = "none"
    clearTimeout(settled)
    settled = window.setTimeout(() => { root.style.overflowAnchor = "" }, 2000)
    const k = kept.current
    k.height = Math.max(k.height, p.height)
    k.page = root.scrollHeight
    if (!k.widths && p.heads.length) k.widths = p.heads.map((th) => th.getBoundingClientRect().width)
  }
  return { nav, fill, keep }
}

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
  const { nav, fill, keep } = useSteadySize(page, pages, `${size}|${total ?? ""}`)
  if (pages <= 1 && !children) return null
  const go = (n: number) => { keep(); onPage(n) }
  const a = page * size + 1
  return (
    <nav ref={nav} aria-label={t("Pages")}
      className={cn("flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 print:hidden", className)}>
      {fill > 0 && <span aria-hidden className="basis-full" style={{ height: fill - 8 /* the gap below it */ }} />}
      <span className="flex items-center gap-3 whitespace-nowrap tabular-nums">
        <span aria-live="polite">
          {total == null ? <bdi dir="ltr">{a}-{a + (shown ?? size) - 1}</bdi>
            : t("{a}-{b} of {n}", { a, b: Math.min(total, a + size - 1), n: total })}
        </span>
        {children}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <button type="button" className={step} disabled={page === 0} onClick={() => go(page - 1)}
            aria-label={t("Previous page")}><ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden /></button>
          {total == null
            ? <span className="px-1.5 tabular-nums">{t("Page {n}", { n: page + 1 })}</span>
            : pageNumbers(page, pages).map((n, i) => n === null
              ? <span key={`gap${i}`} className="px-0.5" aria-hidden>…</span>
              : (
                <button key={n} type="button" onClick={() => go(n)} aria-label={t("Page {n}", { n: n + 1 })}
                  aria-current={n === page ? "page" : undefined}
                  className={cn("h-8 min-w-8 rounded-md px-1.5 font-medium tabular-nums",
                    n === page ? "bg-brand-600 text-white" : "text-zinc-600 hover:bg-zinc-100")}>
                  {n + 1}
                </button>
              ))}
          <button type="button" className={step} disabled={page >= pages - 1} onClick={() => go(page + 1)}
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
        : as === "tr" ? <tr data-pager className="print:hidden"><td colSpan={columnsOf(head)} className="px-3 py-2.5"><div className="sticky start-3 max-w-[calc(100vw-4rem)]">{pager}</div></td></tr>
          : as === "li" ? <li data-pager className="col-span-full py-2.5 print:hidden">{pager}</li>
            : <div data-pager className="col-span-full py-2.5 print:hidden">{pager}</div>}
    </>
  )
}
