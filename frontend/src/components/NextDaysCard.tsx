/*  Next 7 days: guests due in, guests due out and how full the hotel is on
    each of the coming days, so the desk can plan rooms and people. A row
    opens that day's arrivals. */

import { Link } from "react-router-dom"

import type { Snapshot } from "../lib/api"
import { uiDateLocale, useT } from "../lib/i18n"
import { cn } from "../lib/utils"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card"

/** Rooms on the books for one night (kamra.dashboards.occupancy_forecast). */
interface Night { date: string; booked: number; held: number; available: number; occupancy_pct: number }

const COLS = "grid grid-cols-[minmax(0,1fr)_3.75rem_3.75rem_minmax(5.5rem,1fr)] items-center gap-x-2"

export default function NextDaysCard({ days, nights }: { days: Snapshot["coming_days"]; nights?: Night[] }) {
  const { t } = useT()
  const night = new Map((nights ?? []).map((n) => [n.date, n]))
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) =>
    new Date(d + "T00:00:00").toLocaleDateString(uiDateLocale(undefined), o)
  const count = (n: number) => (
    <span className={cn("text-center text-sm tabular-nums", n ? "font-semibold text-zinc-900" : "text-zinc-400")}>{n}</span>
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Next 7 days")}</CardTitle>
        <Link to="/tape" className="text-xs font-medium text-brand-700 hover:underline">{t("View all")}</Link>
      </CardHeader>
      <CardContent className="pt-1">
        <div aria-hidden className={cn(COLS, "pb-1.5 text-[11px] font-medium text-zinc-500")}>
          <span>{t("Day")}</span>
          <span className="text-center">{t("Arrivals")}</span>
          <span className="text-center">{t("Departures")}</span>
          <span>{t("Occupancy")}</span>
        </div>
        <ul className="divide-y divide-zinc-100 border-t border-zinc-100">
          {(days ?? []).map((d) => {
            const n = night.get(d.date)
            const pct = n ? Math.round(n.occupancy_pct) : null
            const day = fmt(d.date, { weekday: "long" })
            const date = fmt(d.date, { day: "numeric", month: "short" })
            return (
              <li key={d.date}>
                <Link
                  to={`/in-house?tab=arrivals&date=${d.date}`}
                  className={cn(COLS, "-mx-2 rounded-lg px-2 py-2 hover:bg-zinc-50")}
                  aria-label={`${day} ${date}, ${t("Arrivals")} ${d.arrivals}, ${t("Departures")} ${d.departures}`
                    + (pct == null ? "" : `, ${t("Occupancy")} ${pct}%`)}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-zinc-900">{day}</span>
                    <span className="block truncate text-xs text-zinc-500">{date}</span>
                  </span>
                  {count(d.arrivals)}
                  {count(d.departures)}
                  {pct == null ? <span className="text-sm text-zinc-400">-</span> : (
                    <span className="flex items-center gap-2"
                      title={t("{occupied} of {total} rooms", { occupied: n!.booked, total: n!.booked + n!.held + n!.available })}>
                      <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-zinc-100">
                        <span className="block h-full rounded-full bg-brand-600" style={{ width: `${Math.min(100, pct)}%` }} />
                      </span>
                      <span className="w-9 text-end text-xs font-medium tabular-nums text-zinc-700">{pct}%</span>
                    </span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
