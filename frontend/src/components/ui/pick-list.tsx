import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Check, ChevronDown } from "lucide-react"
import { cn } from "../../lib/utils"

export type PickOption = {
  value: string
  name: string
  /** A figure in its own column (a price). */
  figure?: string
  /** What the figure is ("per night"), small, next to it. */
  unit?: string
  /** A short state in the last column ("4 left", "Sold out"). */
  note?: string
  tone?: "ok" | "low" | "off"
}

const tones = { ok: "text-emerald-700", low: "text-amber-700", off: "text-rose-600" }

function Detail({ o, className }: { o: PickOption; className?: string }) {
  if (!o.figure && !o.note) return null
  return (
    <span className={cn("flex shrink-0 flex-col items-end whitespace-nowrap sm:flex-row sm:items-baseline", className)}>
      {o.figure && (
        <span className="tabular-nums sm:w-36 sm:text-end">
          <span className="font-medium">{o.figure}</span>
          {o.unit && <span className="ms-1 text-xs text-zinc-500">{o.unit}</span>}
        </span>
      )}
      {o.note != null && (
        <span className={cn("text-xs font-medium tabular-nums sm:w-28 sm:text-end", tones[o.tone ?? "ok"])}>{o.note}</span>
      )}
    </span>
  )
}

/** A dropdown whose lines have columns: the name, a figure and a short state.
 *  (A native select can only draw one run of text per line.) Works like one:
 *  arrows, Home, End, typing a name, Enter, Escape. */
export function PickList({ options, value, onChange, label, labelledBy, className }: {
  options: PickOption[]
  value: string
  onChange: (value: string) => void
  label?: string
  labelledBy?: string
  className?: string
}) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const typed = useRef({ text: "", at: 0 })
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const chosen = options.findIndex((o) => o.value === value)
  const now = options[chosen]

  const show = () => { setActive(Math.max(0, chosen)); setOpen(true) }
  const pick = (i: number) => {
    setOpen(false)
    if (options[i] && options[i].value !== value) onChange(options[i].value)
  }

  // the top layer: neither the dialog's edge nor its scrolling cuts the list off
  useLayoutEffect(() => {
    const ul = list.current, b = button.current
    if (!open || !ul || !b) return
    const place = () => {
      const r = b.getBoundingClientRect(), gap = 4, edge = 8
      const below = window.innerHeight - r.bottom - gap - edge, above = r.top - gap - edge
      const up = below < Math.min(280, ul.scrollHeight) && above > below
      ul.style.maxHeight = `${Math.min(360, up ? above : below)}px`
      const width = Math.min(Math.max(r.width, 320), window.innerWidth - 2 * edge)
      const rtl = getComputedStyle(b).direction === "rtl"
      ul.style.width = `${width}px`
      ul.style.left = `${Math.min(Math.max(edge, rtl ? r.right - width : r.left), window.innerWidth - width - edge)}px`
      ul.style.top = up ? "auto" : `${r.bottom + gap}px`
      ul.style.bottom = up ? `${window.innerHeight - r.top + gap}px` : "auto"
    }
    ul.showPopover?.()
    place()
    const moved = (e: Event) => { if (!(e.target instanceof Node && ul.contains(e.target))) place() }
    window.addEventListener("resize", place)
    window.addEventListener("scroll", moved, true)
    return () => {
      window.removeEventListener("resize", place)
      window.removeEventListener("scroll", moved, true)
    }
  }, [open])
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" })
  }, [open, active, id])

  const onKeyDown = (e: React.KeyboardEvent) => {
    const last = options.length - 1
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show() }
      return
    }
    if (e.key === "Tab") return pick(active)
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); return setOpen(false) }
    const go: Record<string, number> = {
      ArrowDown: Math.min(last, active + 1), ArrowUp: Math.max(0, active - 1), Home: 0, End: last,
    }
    if (e.key in go) { e.preventDefault(); return setActive(go[e.key]) }
    const typing = Date.now() - typed.current.at < 700 && typed.current.text !== ""
    if (e.key === "Enter" || (e.key === " " && !typing)) { e.preventDefault(); return pick(active) }
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    typed.current = { text: (typing ? typed.current.text : "") + e.key.toLocaleLowerCase(), at: Date.now() }
    const i = options.findIndex((o) => o.name.toLocaleLowerCase().startsWith(typed.current.text))
    if (i >= 0) setActive(i)
  }

  return (
    <>
      <button ref={button} type="button" role="combobox" disabled={!options.length} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={`${id}-list`} aria-activedescendant={open ? `${id}-${active}` : undefined}
        aria-label={label} aria-labelledby={labelledBy ? `${labelledBy} ${id}-now` : undefined}
        onClick={() => (open ? setOpen(false) : show())} onBlur={() => setOpen(false)} onKeyDown={onKeyDown}
        className={cn("flex items-center gap-3 text-start", className)}>
        <span id={`${id}-now`} className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <span className="min-w-0 truncate">{now?.name ?? "\u00a0"}</span>
          {now && <Detail o={now} className="text-sm sm:[&>span]:w-auto sm:gap-3" />}
        </span>
        <ChevronDown className="size-4 shrink-0 text-zinc-400" aria-hidden />
      </button>
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" popover="manual" aria-label={label} aria-labelledby={labelledBy}
          // the button keeps the focus, so choosing or scrolling with the mouse does not close the list first
          onMouseDown={(e) => e.preventDefault()}
          className="fixed inset-auto m-0 overflow-y-auto overscroll-contain rounded-xl border border-zinc-200 bg-white p-1 text-sm text-zinc-900 shadow-lg">
          {options.map((o, i) => (
            <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={i === chosen}
              onMouseMove={() => i !== active && setActive(i)} onClick={() => pick(i)}
              className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2",
                i === active && "bg-zinc-100", i === chosen && "bg-brand-50")}>
              <Check className={cn("size-4 shrink-0 text-brand-700", i !== chosen && "invisible")} aria-hidden />
              <span className={cn("min-w-0 flex-1", i === chosen && "font-medium", o.tone === "off" && "text-zinc-500")}>{o.name}</span>
              <Detail o={o} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
