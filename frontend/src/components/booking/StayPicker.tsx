import { useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useT } from "../../lib/i18n"
import { locale } from "../../lib/money"
import { addDays, isoDate, nightsBetween, parseDate, todayPlus } from "../../lib/stay"
import { pill, useWide } from "./Popup"

/** First day of the week where the hotel is (Sunday when unknown). */
function firstDayOfWeek(): number {
  try {
    const l = new Intl.Locale(locale().locale || "en") as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number }
      weekInfo?: { firstDay: number }
    }
    const day = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay
    return day === undefined ? 0 : day % 7
  } catch {
    return 0
  }
}

/** Pick arrival then departure: two months side by side, one on a phone.
 *  Nothing is sent until both days are chosen and applied. */
export function StayCalendar({ checkIn, checkOut, minNights, onApply }: {
  checkIn: string
  checkOut: string
  minNights: number
  onApply: (checkIn: string, checkOut: string) => void
}) {
  const { t, tn, lang } = useT()
  const wide = useWide()
  const today = todayPlus(0)
  const [from, setFrom] = useState(checkIn)
  const [to, setTo] = useState<string | null>(checkOut)
  const [hover, setHover] = useState<string | null>(null)
  const start = parseDate(checkIn) ?? new Date()
  const [month, setMonth] = useState(() => new Date(start.getFullYear(), start.getMonth(), 1))
  const first = firstDayOfWeek()
  const now = parseDate(today)!
  const atStart = month <= new Date(now.getFullYear(), now.getMonth(), 1)
  const end = to ?? (hover && hover > from ? hover : null)
  const tooShort = (day: string) => !to && day > from && nightsBetween(from, day) < minNights

  function pick(day: string) {
    if (!to && day > from && !tooShort(day)) setTo(day)
    else {
      setFrom(day)
      setTo(null)
    }
  }

  const weekdays = Array.from({ length: 7 }, (_, i) =>
    // 2023-01-01 was a Sunday
    new Date(2023, 0, 1 + ((first + i) % 7)).toLocaleDateString(lang, { weekday: "short" }))
  const months = Array.from({ length: wide ? 2 : 1 }, (_, i) => new Date(month.getFullYear(), month.getMonth() + i, 1))
  const move = (by: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + by, 1))
  const nav = "flex size-11 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-100 disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-brand-600"
  const long = (iso: string) =>
    (parseDate(iso) ?? new Date()).toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "short" })

  return (
    <div>
      <div className="grid gap-8 md:grid-cols-2">
        {months.map((m, k) => {
          const lead = (m.getDay() - first + 7) % 7
          const count = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()
          return (
            <div key={m.getTime()}>
              <div className="mb-2 flex items-center justify-between">
                {k === 0
                  ? <button type="button" className={nav} disabled={atStart} onClick={() => move(-1)} aria-label={t("Previous month")}><ChevronLeft className="size-5 rtl:rotate-180" aria-hidden /></button>
                  : <span className="size-11" />}
                <p className="font-semibold text-zinc-900">{m.toLocaleDateString(lang, { month: "long", year: "numeric" })}</p>
                {k === months.length - 1
                  ? <button type="button" className={nav} onClick={() => move(1)} aria-label={t("Next month")}><ChevronRight className="size-5 rtl:rotate-180" aria-hidden /></button>
                  : <span className="size-11" />}
              </div>
              <div className="grid grid-cols-7 text-center text-xs font-medium text-zinc-500" aria-hidden>
                {weekdays.map((w) => <span key={w} className="py-1.5">{w}</span>)}
              </div>
              <div className="grid grid-cols-7 gap-y-1" onMouseLeave={() => setHover(null)}>
                {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
                {Array.from({ length: count }, (_, i) => {
                  const day = isoDate(new Date(m.getFullYear(), m.getMonth(), i + 1))
                  const off = day < today || tooShort(day)
                  const isFrom = day === from
                  const isTo = day === end
                  const inside = !!end && day > from && day < end
                  return (
                    <div key={day} className={
                      (inside ? "bg-brand-100 " : "") +
                      (isFrom && end ? "rounded-s-full bg-brand-100 " : "") +
                      (isTo ? "rounded-e-full bg-brand-100 " : "")
                    }>
                      <button type="button" disabled={off}
                        aria-label={long(day)} aria-pressed={isFrom || isTo}
                        onMouseEnter={() => setHover(day)}
                        onClick={() => pick(day)}
                        className={
                          "mx-auto flex size-11 items-center justify-center rounded-full text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-brand-600 " +
                          (isFrom || isTo
                            ? "bg-brand-600 font-semibold text-[#fff]"
                            : off
                              ? "cursor-not-allowed text-zinc-300 line-through"
                              : "text-zinc-800 hover:bg-brand-50 hover:ring-1 hover:ring-brand-600")
                        }>
                        {(i + 1).toLocaleString(lang)}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 pt-4">
        <p className="text-sm text-zinc-600" aria-live="polite">
          {to
            ? <><b className="font-semibold text-zinc-900">{long(from)} {t("to")} {long(to)}</b>{" · "}{tn(nightsBetween(from, to), "{n} night", "{n} nights")}</>
            : t("Now choose your check-out day")}
          {minNights > 1 && <span className="block text-xs text-zinc-500">{t("{n}-night minimum", { n: minNights })}</span>}
        </p>
        <button type="button" className={pill.solid + " max-md:w-full"} disabled={!to}
          onClick={() => to && onApply(from, to < addDays(from, 1) ? addDays(from, 1) : to)}>
          {t("Apply dates")}
        </button>
      </div>
    </div>
  )
}
