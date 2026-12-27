import { useEffect, useState } from "react"
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react"
import { getCalendar, type CalendarData } from "../lib/api"
import { Button } from "./ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card"
import { cn } from "../lib/utils"
import { cur, moneyLocale, fmtAmount, isWeekend } from "../lib/money"
import { t as translate, useUILanguage, uiDateLocale, localName } from "../lib/i18n"
import { addDays, todayPlus } from "../lib/stay"

const inr = (n: number) =>
  fmtAmount(n)

function cellTone(available: number, total: number) {
  if (available === 0) return "bg-rose-50 text-rose-700"
  if (available <= Math.max(1, Math.floor(total * 0.25)))
    return "bg-amber-50 text-amber-800"
  return "bg-white text-zinc-700"
}

const DAYS = 14

/** Midnight here, not in UTC: new Date("2026-07-20") is still the 19th west of it. */
const localDay = (iso: string) => new Date(iso + "T00:00:00")

function rangeLabel(dates: string[]) {
  if (!dates.length) return ""
  const f = localDay(dates[0]),
    l = localDay(dates[dates.length - 1])
  const fmt = (d: Date, withYear: boolean) =>
    d.toLocaleDateString(uiDateLocale(moneyLocale()), {
      day: "numeric",
      month: "short",
      ...(withYear ? { year: "numeric" } : {}),
    })
  return `${fmt(f, f.getFullYear() !== l.getFullYear())} - ${fmt(l, true)}`
}

export function CalendarView(props: {
  onPick?: (roomType: string, date: string) => void
  refreshKey: number
}) {
  useUILanguage()
  const [data, setData] = useState<CalendarData | null>(null)
  const [start, setStart] = useState(() => todayPlus(0))
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setLoading(true)
    getCalendar(DAYS, start)
      .then(setData)
      .finally(() => setLoading(false))
  }, [props.refreshKey, start])

  if (!data) {
    return <p className="py-8 text-center text-sm text-zinc-400">{translate("Loading…")}</p>
  }

  const dayLabel = (iso: string) => {
    const d = localDay(iso)
    return {
      dow: d.toLocaleDateString(uiDateLocale(moneyLocale()), { weekday: "short" }),
      day: d.getDate(),
      weekend: isWeekend(d),
    }
  }

  return (
    <Card>
      <CardHeader className="flex-wrap gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <CardTitle>{translate("Availability · ")}{rangeLabel(data.dates)}</CardTitle>
          {props.onPick && (
            <span className="text-xs text-zinc-400">{translate("Click a cell to start a booking")}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="outline"
            aria-label={translate("Previous 14 days")}
            onClick={() => setStart((s) => addDays(s, -DAYS))}
          >
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <Button
            variant="outline"
            disabled={start === todayPlus(0)}
            onClick={() => setStart(todayPlus(0))}
          >
            <CalendarDays className="size-4" aria-hidden />{translate(" Today")}</Button>
          <input
            type="date"
            aria-label={translate("Jump to date")}
            className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm focus:outline-2 focus:outline-offset-1 focus:outline-brand-600"
            value={start}
            onChange={(e) => e.target.value && setStart(e.target.value)}
          />
          <Button
            variant="outline"
            aria-label={translate("Next 14 days")}
            onClick={() => setStart((s) => addDays(s, DAYS))}
          >
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
        </div>
      </CardHeader>
      <CardContent className={cn(loading && "opacity-60 transition-opacity")}>
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th className="sticky start-0 z-10 bg-white pe-3 text-start text-xs font-medium text-zinc-500">{translate("Room type")}</th>
                {data.dates.map((d) => {
                  const l = dayLabel(d)
                  const isToday = d === todayPlus(0)
                  return (
                    <th
                      key={d}
                      className={cn(
                        "min-w-14 px-1 pb-2 text-center text-xs font-medium",
                        l.weekend ? "text-brand-700" : "text-zinc-500",
                        isToday && "rounded-t-md bg-brand-50",
                      )}
                    >
                      <div>{l.dow}</div>
                      <div className="text-sm font-semibold">{l.day}</div>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {/* a type with no rooms (the channel manager's unmapped
                  placeholder) has nothing to sell */}
              {data.room_types.filter((rt) => rt.total_rooms > 0).map((rt) => (
                <tr key={rt.room_type}>
                  <td className="sticky start-0 z-10 max-w-36 bg-white py-1 pe-3 font-medium sm:max-w-none sm:whitespace-nowrap">
                    {localName(rt.room_type_name)}
                    <span className="ms-1 text-xs font-normal text-zinc-400">
                      ×{rt.total_rooms}
                    </span>
                  </td>
                  {rt.cells.map((c) => (
                    <td key={c.date} className="p-0.5">
                      <button
                        onClick={() => props.onPick?.(rt.room_type, c.date)}
                        disabled={c.available === 0 || !props.onPick}
                        title={translate("{v0} · {v1} · {v2} left · {v3}{v4}", { v0: String(localName(rt.room_type_name)), v1: String(c.date), v2: String(c.available), v3: String(cur()), v4: String(inr(c.rate)) })}
                        className={cn(
                          "w-full rounded-md border border-zinc-200 px-1 py-1.5 text-center transition-colors",
                          props.onPick && "hover:border-brand-600",
                          "focus-visible:outline-2 focus-visible:outline-brand-600",
                          "disabled:cursor-not-allowed",
                          cellTone(c.available, rt.total_rooms),
                        )}
                      >
                        <div className="text-sm font-semibold leading-none">
                          {c.available}
                        </div>
                        <div className="mt-0.5 text-[10px] leading-none opacity-90">
                          {cur()}{inr(c.rate)}
                        </div>
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-zinc-400">{translate("Number = rooms available · price = 2-adult nightly rate with seasons applied. Weekend days are highlighted.")}</p>
      </CardContent>
    </Card>
  )
}
