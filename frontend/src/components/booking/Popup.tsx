import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { X } from "lucide-react"
import { useT } from "../../lib/i18n"

const WIDE = "(min-width: 768px)"

/** Is there room for a panel under its button, or only for a bottom sheet? */
export function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches)
  useEffect(() => {
    const m = window.matchMedia(WIDE)
    const on = () => setWide(m.matches)
    m.addEventListener("change", on)
    return () => m.removeEventListener("change", on)
  }, [])
  return wide
}

/** A pop-up in the middle of the screen; on a phone it slides up from the
 *  bottom. A native <dialog>, so focus and Escape are handled by the browser. */
export function Popup({ title, onClose, children, footer, size = "md" }: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: "sm" | "md" | "lg"
}) {
  const { t } = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
    const before = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = before
    }
  }, [])
  const width = { sm: "md:max-w-md", md: "md:max-w-2xl", lg: "md:max-w-5xl" }[size]
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close()
      }}
      className={
        "booking-popup fixed inset-x-0 bottom-0 top-auto m-0 max-h-[88dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-white p-0 " +
        "text-zinc-900 shadow-2xl backdrop:bg-black/50 md:inset-0 md:m-auto md:h-fit md:rounded-3xl " + width
      }
    >
      <div className="flex max-h-[88dvh] flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-5 py-3.5">
          <h2 id={titleId} className="min-w-0 text-lg font-semibold">{title}</h2>
          <button type="button" onClick={() => ref.current?.close()} aria-label={t("Close")}
            className="-me-2 flex size-11 shrink-0 items-center justify-center rounded-full text-zinc-600 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-600">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && (
          <div className="border-t border-zinc-200 px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">{footer}</div>
        )}
      </div>
    </dialog>
  )
}

/** A button's own panel: under the button where there is room, a bottom
 *  sheet on a phone. The parent keeps the open state. */
export function Dropdown({ open, onClose, title, button, children, footer, align = "start", width = "w-80" }: {
  open: boolean
  onClose: () => void
  title: string
  button: ReactNode
  children: ReactNode
  footer?: ReactNode
  align?: "start" | "center" | "end"
  width?: string
}) {
  const wide = useWide()
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open || !wide) return
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      close.current()
      box.current?.querySelector<HTMLElement>("button")?.focus()
    }
    document.addEventListener("pointerdown", away)
    document.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("pointerdown", away)
      document.removeEventListener("keydown", key)
    }
  }, [open, wide])
  const side = {
    start: "start-0",
    center: "start-1/2 -translate-x-1/2 rtl:translate-x-1/2",
    end: "end-0",
  }[align]
  return (
    <div ref={box} className="relative min-w-0">
      {button}
      {open && wide && (
        <div role="dialog" aria-label={title}
          className={`absolute top-full z-50 mt-3 rounded-2xl border border-zinc-200 bg-white shadow-xl ${side} ${width}`}>
          <div className="max-h-[70dvh] overflow-y-auto p-4">{children}</div>
          {footer && <div className="border-t border-zinc-200 px-4 py-3">{footer}</div>}
        </div>
      )}
      {open && !wide && (
        <Popup title={title} onClose={onClose} footer={footer}>{children}</Popup>
      )}
    </div>
  )
}

/** Minus, count, plus. */
export function Stepper({ value, min, max, onChange, label }: {
  value: number
  min: number
  max: number
  onChange: (n: number) => void
  label: string
}) {
  const { t } = useT()
  const btn =
    "flex size-10 items-center justify-center rounded-full border border-zinc-300 bg-white text-xl leading-none text-zinc-800 " +
    "hover:border-brand-600 hover:text-brand-ink disabled:cursor-not-allowed disabled:opacity-35 " +
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <button type="button" className={btn} aria-label={t("less")} disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}>−</button>
      <span className="w-8 text-center text-base font-semibold tabular-nums" aria-live="polite">{value}</span>
      <button type="button" className={btn} aria-label={t("more")} disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}>+</button>
    </div>
  )
}

/** The page's round buttons: outlined, filled, or filled once chosen. */
export const pill = {
  outline:
    "inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-brand-600 bg-white px-6 text-sm font-semibold text-brand-ink " +
    "transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
  solid:
    "inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-brand-600 bg-brand-600 px-6 text-sm font-semibold text-[#fff] " +
    "transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
}
