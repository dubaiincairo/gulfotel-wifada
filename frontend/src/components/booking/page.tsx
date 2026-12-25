/** The parts every guest booking page shares: the header with its dates and
 *  guests search, the promo code, the benefits strip, and the bar that carries
 *  the choice to the confirm step. */
import { useState, type ReactNode } from "react"
import { ArrowRight, Check, ChevronRight, ChevronUp, Clock, Search, ShieldCheck, Tag, Wallet, X, Zap } from "lucide-react"
import { callGuest } from "../../lib/api"
import { localName, t as translate, useT } from "../../lib/i18n"
import { serverError } from "../../lib/resource"
import { addDays, nightsBetween, parseDate, todayPlus } from "../../lib/stay"
import { LanguageSwitcher } from "../LanguageSwitcher"
import { Dropdown, pill, Popup } from "./Popup"
import type { Terms } from "./rates"
import type { Showcase, StayResult } from "./shared"
import { StayCalendar } from "./StayPicker"

type Property = Showcase["property"]

export const initials = (name: string) =>
  name.split(" ").map((w) => w[0]).slice(0, 2).join("")

/** Dates and party sizes in the guest's language. */
export function useStayText() {
  const { t, tn, lang } = useT()
  const day = (iso: string, opts: Intl.DateTimeFormatOptions) => (parseDate(iso) ?? new Date()).toLocaleDateString(lang, opts)
  return {
    fmtDay: (iso: string) => day(iso, { weekday: "short", day: "numeric", month: "short" }),
    fmtShort: (iso: string) => day(iso, { day: "numeric", month: "short" }),
    partyLabel: (party: { adults: number; children: number }) =>
      tn(party.adults, "{n} adult", "{n} adults") +
      (party.children > 0 ? `${t(", ")}${tn(party.children, "{n} child", "{n} children")}` : ""),
  }
}

/** Cancellation terms from the property's real policy (the same rules as
 *  cancellation_preview): free while more than free_cancel_days remain before
 *  arrival. Tiered policies are not in the payload, so they get no claim at
 *  all; non-refundable rates and peak dates say so per rate. */
export function useCancelTerms(p: Property | undefined, checkIn: string) {
  const { t } = useT()
  const { fmtDay } = useStayText()
  return (r?: StayResult, plan?: { non_refundable?: boolean } | null): Terms | null => {
    if (!p) return null
    if (plan?.non_refundable)
      return { free: false, text: t("Non-refundable: the full stay is charged if you cancel or don't arrive") }
    if (r?.quote?.stay_rules?.non_refundable)
      return { free: false, text: t("Non-refundable: the full stay is charged if you cancel") }
    if (p.has_cancellation_tiers) return null
    if (p.cancellation_fee === "None" || !p.free_cancel_days) return { free: true, text: t("Free cancellation") }
    const until = addDays(checkIn, -p.free_cancel_days)
    const late = p.cancellation_fee === "Full Stay" ? t("Non-refundable") : t("Cancellation fee: first night")
    return until >= todayPlus(0)
      ? { free: true, text: t("Free cancellation until {date}", { date: fmtDay(until) }), until, after: late }
      : { free: false, text: late }
  }
}

export function LanguagePill() {
  return (
    <LanguageSwitcher className="h-11 !rounded-full !border-0 !bg-zinc-100 !px-3 !text-sm [&>select]:w-24 max-md:!px-2.5 max-md:[&>select]:w-[5.75rem] max-md:[&>svg]:hidden" />
  )
}

export function BrandMark({ name, logo }: { name: string; logo?: string | null }) {
  const { t } = useT()
  return logo
    ? <img src={logo} alt={t("{property} logo", { property: localName(name) })} className="h-11 w-14 shrink-0 object-contain" />
    : <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-600 font-semibold text-[#fff]" aria-hidden>{initials(name)}</span>
}

/** The header without a search, for the steps after the rooms. */
export function PlainHeader({ name, logo, note }: { name: string; logo?: string | null; note?: ReactNode }) {
  return (
    <header className="bg-white shadow-sm">
      <div className="mx-auto flex min-h-[72px] max-w-[1340px] items-center gap-3 px-4 py-2 md:px-5">
        {logo && <img src={logo} alt="" className="h-11 w-14 shrink-0 object-contain" />}
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 text-base font-semibold leading-snug rtl:leading-relaxed md:text-lg">{localName(name)}</h1>
          {note && <p className="text-sm text-zinc-600">{note}</p>}
        </div>
        <LanguagePill />
      </div>
    </header>
  )
}

export type OpenPanel = "dates" | "guests"

/** Header with the dates and guests search. */
export function SearchHeader({ heading, property: p, note, from, to, minNights, guestsLabel, guestsTitle, guests, open, setOpen, onDates, onSearch, blocked, promo, onPromo }: {
  /** The hotel's name is this page's own title. */
  heading?: boolean
  property: Property
  /** Under the hotel's name. */
  note: ReactNode
  from: string
  to: string
  minNights: number
  guestsLabel: string
  guestsTitle: string
  guests: ReactNode
  open: string | null
  setOpen: (panel: OpenPanel | null) => void
  onDates: (from: string, to: string) => void
  onSearch: () => void
  /** A child's age is still missing. */
  blocked: boolean
  promo: ReactNode
  /** Opens the promo code on screens with no room for it in the header;
   *  `active` once a code is applied. */
  onPromo: { open: () => void; active: boolean }
}) {
  const { t, tn } = useT()
  const { fmtDay, fmtShort } = useStayText()
  const name = localName(p.property_name)
  const Name = heading ? "h1" : "p"
  const half = "flex min-h-12 min-w-0 flex-1 flex-col items-start justify-center rounded-full px-4 text-start hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-600"
  const day = (iso: string) => <><span className="max-md:hidden">{fmtDay(iso)}</span><span className="md:hidden">{fmtShort(iso)}</span></>
  return (
    <header className="z-40 bg-white shadow-sm xl:sticky xl:top-0">
      <div className="mx-auto flex max-w-[1340px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 md:px-5 xl:h-[84px] xl:flex-nowrap xl:py-0">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <BrandMark name={p.property_name} logo={p.logo_url} />
          <div className="min-w-0">
            <Name className="line-clamp-2 text-base font-semibold leading-snug text-zinc-900 rtl:leading-relaxed md:truncate md:text-lg">{name}</Name>
            {note}
          </div>
        </div>
        <div className="order-3 w-full md:mx-auto md:max-w-xl xl:order-none xl:w-auto xl:max-w-none">
          <div className="flex items-center rounded-full border border-zinc-300 bg-white p-1 shadow-sm">
            <Dropdown open={open === "dates"} onClose={() => setOpen(null)} title={t("Your dates")} width="w-[44rem]" align="center"
              button={
                <button type="button" className={half + " w-full"} aria-expanded={open === "dates"} onClick={() => setOpen(open === "dates" ? null : "dates")}>
                  <span className="text-xs text-zinc-500">{t("Dates")}{" · "}{tn(nightsBetween(from, to), "{n} night", "{n} nights")}</span>
                  <span className="flex max-w-full items-center gap-1.5 whitespace-nowrap text-sm font-medium text-zinc-900 md:text-[15px]">
                    {day(from)}
                    <ArrowRight className="size-3.5 shrink-0 text-zinc-500 rtl:rotate-180" aria-label={t("to")} />
                    {day(to)}
                  </span>
                </button>
              }>
              <StayCalendar key={from + to} checkIn={from} checkOut={to} minNights={minNights} onApply={onDates} />
            </Dropdown>
            <span className="h-7 w-px shrink-0 bg-zinc-200" aria-hidden />
            <div className="min-w-0 flex-1 xl:flex-none">
              <Dropdown open={open === "guests"} onClose={() => setOpen(null)} title={guestsTitle} width="w-[22rem]" align="end"
                footer={<button type="button" className={pill.solid + " w-full"} disabled={blocked} onClick={() => setOpen(null)}>{t("Done")}</button>}
                button={
                  <button type="button" className={half + " w-full"} aria-expanded={open === "guests"} onClick={() => setOpen(open === "guests" ? null : "guests")}>
                    <span className="max-w-full truncate text-xs text-zinc-500">{guestsTitle}</span>
                    <span className="max-w-full truncate text-sm font-medium text-zinc-900 md:text-[15px]">{guestsLabel}</span>
                  </button>
                }>
                {guests}
              </Dropdown>
            </div>
            <button type="button" aria-label={t("Check availability")} disabled={blocked}
              onClick={() => { setOpen(null); onSearch(); document.getElementById("stay-results")?.scrollIntoView({ behavior: "smooth", block: "start" }) }}
              className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[#fff] hover:bg-brand-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
              <Search className="size-4.5" aria-hidden />
            </button>
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 xl:flex-1">
          <div className="max-xl:hidden">{promo}</div>
          <button type="button" aria-label={t("Promo code")} onClick={onPromo.open}
            className={"flex size-11 items-center justify-center rounded-full xl:hidden " + (onPromo.active ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-700")}>
            <Tag className="size-4.5" aria-hidden />
          </button>
          <LanguagePill />
        </div>
      </div>
    </header>
  )
}

/** Type a promo code; the server says whether it is good. `applied` is the
 *  code the prices on the page already include. */
export function PromoCode({ property, nights, applied, onApplied, look }: {
  property: string
  nights: number
  applied: string
  onApplied: (code: string) => void
  look: "pill" | "field"
}) {
  const { t } = useT()
  const [code, setCode] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  async function apply() {
    if (!code.trim()) return
    try {
      const r = await callGuest<{ ok: boolean; message: string }>("kamra.public_api.check_voucher", { property, code: code.trim(), nights })
      setProblem(r.ok ? null : r.message)
      onApplied(r.ok ? code.trim() : "")
    } catch (e) {
      setProblem(serverError(e))
      onApplied("")
    }
  }
  if (applied)
    return (
      <p className={"flex items-center gap-2 text-sm text-emerald-700 " + (look === "pill" ? "h-11 rounded-full border border-emerald-600 bg-emerald-50 px-4" : "")}>
        <Tag className="size-4 shrink-0" aria-hidden />
        <b className="truncate font-semibold"><bdi>{applied.toUpperCase()}</bdi></b>
        <button type="button" aria-label={t("Remove promo code")} className="ms-auto flex size-8 items-center justify-center rounded-full hover:bg-emerald-100"
          onClick={() => { onApplied(""); setCode(""); setProblem(null) }}><X className="size-4" aria-hidden /></button>
      </p>
    )
  return (
    <div className="relative">
      <div className="flex h-11 items-center overflow-hidden rounded-full border border-zinc-300 bg-white ps-4 focus-within:border-brand-600">
        <Tag className="size-4 shrink-0 text-zinc-500" aria-hidden />
        <input aria-label={t("Promo code")} placeholder={t("Promo code")} value={code}
          className={"min-w-0 bg-transparent px-2 text-base outline-none placeholder:text-zinc-500 md:text-sm " + (look === "pill" ? "w-28" : "flex-1")}
          onChange={(e) => { setCode(e.target.value); setProblem(null) }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void apply() } }} />
        <button type="button" disabled={!code.trim()} onClick={apply}
          className="h-full shrink-0 bg-brand-600 px-5 text-sm font-semibold text-[#fff] hover:bg-brand-700 disabled:bg-zinc-100 disabled:text-zinc-500">{t("Apply")}</button>
      </div>
      {problem && (
        <p role="alert" className={"text-sm text-rose-700 " + (look === "pill" ? "absolute start-0 top-full z-10 mt-2 w-64 rounded-xl border border-rose-200 bg-white p-3 shadow-lg" : "mt-2")}>{translate(problem)}</p>
      )}
    </div>
  )
}

export function PromoPopup({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { t } = useT()
  return <Popup title={t("Promo code")} size="sm" onClose={onClose}>{children}</Popup>
}

/** The benefits strip: each line comes from a real setting. */
export function TrustStrip({ property: p }: { property: Property }) {
  const { t, tn } = useT()
  const lines: { icon: typeof Check; text: string }[] = [
    ...(p.payment_mode === "Pay at hotel" ? [{ icon: Wallet, text: t("No payment today, pay at the property") }] : []),
    ...(p.has_cancellation_tiers || p.non_refundable_rates === "all" ? [] : p.non_refundable_rates ? [{ icon: ShieldCheck, text: t("Free cancellation on selected rates") }] : p.cancellation_fee === "None" || !p.free_cancel_days
      ? [{ icon: ShieldCheck, text: t("Free cancellation") }]
      : [{ icon: ShieldCheck, text: tn(p.free_cancel_days,
          "Free cancellation up to {n} day before arrival", "Free cancellation up to {n} days before arrival") }]),
    ...(p.booking_mode !== "Request to Book" ? [{ icon: Zap, text: t("Instant confirmation") }] : []),
    { icon: Clock, text: t("Check-in from {in}, check-out by {out}", { in: p.checkin_time.slice(0, 5), out: p.checkout_time.slice(0, 5) }) },
  ].slice(0, 3)
  return (
    <ul className="flex justify-center gap-x-14 border-b border-brand-100 bg-brand-50 px-4 py-2 text-xs font-semibold text-brand-900 md:py-3 md:text-sm">
      {lines.map(({ icon: Icon, text }, i) => (
        <li key={text} className={"items-center gap-2 " + (i === 0 ? "flex" : i === 1 ? "hidden md:flex" : "hidden lg:flex")}><Icon className="size-4 shrink-0" aria-hidden />{text}</li>
      ))}
    </ul>
  )
}

/** The chosen total, floating at the bottom, with the way on. */
export function ContinueBar({ total, note, disabled, onOpen, onContinue }: {
  total: string
  note: string
  disabled: boolean
  onOpen: () => void
  onContinue: () => void
}) {
  const { t } = useT()
  return (
    <div className="fixed inset-x-3 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-md items-center gap-3 rounded-full bg-zinc-900 p-2 text-white shadow-2xl">
      <button type="button" onClick={onOpen} aria-label={t("Your stay")}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-full text-start focus-visible:outline-2 focus-visible:outline-white">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/15"><ChevronUp className="size-5" aria-hidden /></span>
        <span className="min-w-0">
          <span className="block truncate text-lg font-semibold leading-tight tabular-nums">{total}</span>
          <span className="block truncate text-xs opacity-85">{note}</span>
        </span>
      </button>
      <button type="button" disabled={disabled} onClick={onContinue} className={pill.solid + " shrink-0 !border-transparent "}>
        {t("Continue")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
      </button>
    </div>
  )
}
