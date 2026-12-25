import { useEffect, useState, type ReactNode } from "react"
import {
  AirVent, Baby, Bath, BedDouble, Blinds, CalendarDays, Camera, Check, ChevronDown, ChevronRight, CigaretteOff, Coffee, Crown, Info,
  Landmark, Microwave, Refrigerator, Ruler, Shirt, ShieldCheck, ShowerHead, Sofa, Tv, UserRound, Users, Wallet, Wifi, Wind, X,
  type LucideIcon,
} from "lucide-react"
import { Link } from "react-router-dom"
import { callGuest } from "../../lib/api"
import { localName, t as translate, useT } from "../../lib/i18n"
import { parseDate } from "../../lib/stay"
import { pill, Popup, useWide } from "./Popup"
import { imagesOf, mealsIn, money, type Photo, type Plan, type Showcase, type StayResult } from "./shared"

export type Room = Showcase["room_types"][number]
type MealPlan = Showcase["meal_plans"][number]
export interface Terms { free: boolean; text: string; until?: string; after?: string }

const textLink =
  "inline-flex min-h-8 items-center gap-1 text-sm font-semibold text-brand-ink underline-offset-4 hover:underline " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"

export function Capacity({ rt }: { rt: Room }) {
  const { t } = useT()
  return (
    <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-medium text-zinc-700">
      <span className="inline-flex items-center gap-1"><UserRound className="size-4" aria-hidden />{t("Max adults: {n}", { n: rt.adults_capacity })}</span>
      {rt.children_capacity > 0 && (
        <span className="inline-flex items-center gap-1 border-s border-zinc-300 ps-2.5"><Baby className="size-4" aria-hidden />{t("Max children: {n}", { n: rt.children_capacity })}</span>
      )}
    </p>
  )
}

/** An icon for the amenities hotels list most; a tick for any other. */
const AMENITY_ICONS: [RegExp, LucideIcon][] = [
  [/air.?con|\bac\b/i, AirVent], [/bathtub|\bbath\b|jacuzzi/i, Bath], [/bathroom|shower/i, ShowerHead], [/\bbeds?\b/i, BedDouble],
  [/curtain|blackout/i, Blinds], [/smok/i, CigaretteOff], [/coffee|tea\b|kettle/i, Coffee], [/microwave/i, Microwave],
  [/mini.?bar|fridge|refrigerator/i, Refrigerator], [/iron|wardrobe|closet|laundry/i, Shirt], [/sofa|living/i, Sofa],
  [/\btv\b|television/i, Tv], [/wi-?fi|internet/i, Wifi], [/hair.?dryer/i, Wind],
]
const amenityIcon = (name: string) => AMENITY_ICONS.find(([re]) => re.test(name))?.[1] ?? Check

const bedsOf = (rt: Room) =>
  rt.bed_configuration ? translate(rt.bed_configuration) : rt.bed_type ? translate("{type} bed", { type: translate(rt.bed_type) }) : ""

/** View, size and beds: what tells one room from the next. */
function highlightsOf(rt: Room): { icon: LucideIcon; text: string }[] {
  const beds = bedsOf(rt)
  return [
    ...(rt.room_view ? [{ icon: Landmark, text: translate("{view} view", { view: translate(rt.room_view) }) }] : []),
    ...(rt.room_size ? [{ icon: Ruler, text: translate("{n} m²", { n: rt.room_size }) }] : []),
    ...(beds ? [{ icon: BedDouble, text: beds }] : []),
  ]
}

const TOP_AMENITIES = 3

/** Under the room's photo: its highlights and the first few amenities. */
export function RoomSummary({ rt }: { rt: Room }) {
  const { t } = useT()
  const highlights = highlightsOf(rt)
  return (
    <>
      {highlights.length > 0 && (
        <div>
          <h4 className="text-sm text-zinc-600">{t("Room highlights")}</h4>
          <ul className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1.5 font-medium text-zinc-900">
            {highlights.map(({ icon: Icon, text }) => (
              <li key={text} className="inline-flex items-center gap-2"><Icon className="size-4 shrink-0 text-zinc-600" aria-hidden />{text}</li>
            ))}
          </ul>
        </div>
      )}
      {rt.amenities.length > 0 && (
        <div>
          <h4 className="text-sm text-zinc-600">{t("Top amenities")}</h4>
          <ul className="mt-2 flex flex-wrap gap-2">
            {rt.amenities.slice(0, TOP_AMENITIES).map((a) => {
              const Icon = amenityIcon(a)
              return (
                <li key={a} className="inline-flex min-h-9 items-center gap-2 rounded-full border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-900 shadow-sm">
                  <Icon className="size-4 shrink-0" aria-hidden />{translate(a)}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </>
  )
}

/** The room's first photo, opening all of them. */
export function RoomPhoto({ rt, className, onOpen }: { rt: Room; className: string; onOpen: (photos: Photo[]) => void }) {
  const { t } = useT()
  const photos = imagesOf(rt.media)
  if (!photos.length)
    return (
      <div className={"flex items-center justify-center rounded-xl bg-zinc-200/60 " + className}>
        <BedDouble className="size-10 text-zinc-400" aria-hidden />
      </div>
    )
  return (
    <button type="button" onClick={() => onOpen(photos)}
      aria-label={t("Open photo {n} of {name}", { n: 1, name: localName(rt.room_type_name) })}
      className={"group relative block w-full overflow-hidden rounded-xl bg-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 " + className}>
      <img src={photos[0].url} alt={localName(rt.room_type_name)} loading="lazy"
        className="size-full object-cover transition duration-500 group-hover:scale-[1.03]" />
      {photos.length > 1 && (
        <span className="absolute bottom-2 start-2 inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1.5 text-xs font-semibold text-[#fff]">
          <Camera className="size-3.5" aria-hidden />
          {t("See all {n} photos", { n: photos.length })}
        </span>
      )}
    </button>
  )
}

export function MealsLine({ plan, className = "" }: { plan?: MealPlan; className?: string }) {
  const { t } = useT()
  const meals = mealsIn(plan)
  if (!meals) return null
  if (!meals.breakfast && !meals.lunch && !meals.dinner)
    return (
      <p className={"flex items-center gap-1.5 text-sm text-zinc-600 " + className}><Check className="size-4 text-emerald-700" aria-hidden />{t("Room only")}</p>
    )
  const rows: [string, boolean][] = [[t("Breakfast"), meals.breakfast], [t("Lunch"), meals.lunch], [t("Dinner"), meals.dinner]]
  return (
    <ul className={"flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-600 " + className}>
      {rows.map(([name, on]) => (
        <li key={name} className="inline-flex items-center gap-1">
          {on
            ? <Check className="size-4 text-emerald-700" aria-label={t("included")} />
            : <X className="size-4 text-rose-700" aria-label={t("not included")} />}
          {name}
        </li>
      ))}
    </ul>
  )
}

export function CancelLine({ terms }: { terms: Terms | null }) {
  if (!terms) return null
  return (
    <p className={"flex items-center gap-1.5 text-sm font-semibold " + (terms.free ? "text-emerald-700" : "text-zinc-600")}>
      {terms.free ? <ShieldCheck className="size-4 shrink-0" aria-hidden /> : <Info className="size-4 shrink-0" aria-hidden />}
      {terms.text}
    </p>
  )
}

/** How much lower the total is than the crossed-out one, from the server. */
function OfferBadge({ percent }: { percent: number }) {
  const { t } = useT()
  return (
    <p className="mb-1.5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#04694d] p-1 ps-2.5 text-xs font-medium text-[#fff] shadow-sm">
      <Crown className="size-3.5 shrink-0 fill-[#fff6db] text-[#fff6db]" aria-hidden />
      <span className="uppercase tracking-wide rtl:tracking-normal">{t("Exclusive offer")}</span>
      <span className="rounded-full bg-[#fff] px-2.5 py-0.5 text-sm font-semibold text-[#047857]">{t("{n}% off", { n: percent })}</span>
    </p>
  )
}

export function Price({ plan, nights, align = "end" }: { plan: Plan; nights: number; align?: "start" | "end" }) {
  const { t, tn } = useT()
  const taxes = plan.taxes_and_fees ?? 0
  return (
    <div className={align === "end" ? "text-start md:text-end" : "text-start"}>
      {(plan.percent_off ?? 0) > 0 && <OfferBadge percent={plan.percent_off!} />}
      {!!plan.list_amount && plan.list_amount > plan.amount_after_tax && (
        <p className="text-sm text-zinc-500 line-through tabular-nums">{money(plan.list_amount)}</p>
      )}
      <p className="whitespace-nowrap text-xl font-semibold leading-tight tabular-nums text-zinc-900 md:text-[1.75rem]">{money(plan.amount_after_tax)}</p>
      <p className="mt-0.5 text-xs text-zinc-700">{tn(nights, "Total for {n} night", "Total for {n} nights")}</p>
      <p className="text-xs text-zinc-500">
        {taxes > 0 ? t("Includes {amount} taxes and fees", { amount: money(taxes) }) : t("Taxes and fees included")}
      </p>
    </div>
  )
}

export function SelectButton({ on, disabled, onClick, className = "" }: { on: boolean; disabled?: boolean; onClick: () => void; className?: string }) {
  const { t } = useT()
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick}
      className={(on ? pill.solid : pill.outline) + " " + className}>
      {on ? <><Check className="size-4" aria-hidden />{t("Selected")}</> : t("Select room")}
    </button>
  )
}

/** What the nearby-dates lookup needs to ask for the same stay. */
export interface StayQuery {
  property: string
  check_in_date: string
  check_out_date: string
  adults: number
  children: number
  child_ages?: number[]
  pets: number
  voucher_code?: string
}

interface NearbyDay { check_in_date: string; check_out_date: string; amount_after_tax: number | null }

/** The same room, rate and nights a few days either side. */
function NearbyPrices({ room, plan, stay, onPick }: {
  room: string
  plan: Plan
  stay: StayQuery
  onPick: (checkIn: string, checkOut: string) => void
}) {
  const { t, tn, lang } = useT()
  const [days, setDays] = useState<NearbyDay[] | null>(null)
  const [failed, setFailed] = useState(false)
  const ask = JSON.stringify({ ...stay, room_type: room, meal_plan: plan.meal_plan, rate_plan: plan.rate_plan || undefined })
  useEffect(() => {
    let live = true
    setDays(null)
    setFailed(false)
    callGuest<NearbyDay[]>("kamra.public_api.nearby_prices", JSON.parse(ask))
      .then((d) => live && setDays(d))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [ask])
  const day = (iso: string) => (parseDate(iso) ?? new Date()).toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "short" })
  if (failed) return <p role="alert" className="mt-3 text-sm text-zinc-600">{t("We couldn't load prices for other dates. Please try again later.")}</p>
  if (!days)
    return (
      <div className="mt-3 flex gap-2 overflow-hidden" aria-busy="true" aria-label={t("Loading…")}>
        {Array.from({ length: 7 }, (_, i) => <div key={i} className="h-[4.5rem] min-w-24 flex-1 animate-pulse rounded-xl bg-zinc-100" />)}
      </div>
    )
  const lowest = Math.min(...days.map((d) => d.amount_after_tax ?? Infinity))
  const nights = Math.round(((parseDate(stay.check_out_date)?.getTime() ?? 0) - (parseDate(stay.check_in_date)?.getTime() ?? 0)) / 86_400_000)
  return (
    <div className="mt-3">
      <p className="mb-2 text-xs text-zinc-500">{tn(nights, "Total for {n} night, by check-in day", "Total for {n} nights, by check-in day")}</p>
      <ul className="flex gap-2 overflow-x-auto pb-1">
        {days.map((d) => {
          const on = d.check_in_date === stay.check_in_date
          return (
            <li key={d.check_in_date} className="min-w-[6.5rem] flex-1">
              <button type="button" disabled={on || d.amount_after_tax === null} aria-current={on || undefined}
                onClick={() => onPick(d.check_in_date, d.check_out_date)}
                className={"flex h-full w-full flex-col items-center gap-0.5 rounded-xl border px-2 py-2.5 text-xs focus-visible:outline-2 focus-visible:outline-brand-600 " +
                  (on ? "border-brand-600 bg-brand-50" : d.amount_after_tax === null ? "border-zinc-200 bg-zinc-50 text-zinc-500" : "border-zinc-200 hover:border-brand-600")}>
                <span className="whitespace-nowrap text-zinc-600">{day(d.check_in_date)}</span>
                <span className={"whitespace-nowrap text-sm font-semibold tabular-nums " +
                  (d.amount_after_tax === null ? "font-normal text-zinc-500" : d.amount_after_tax === lowest ? "text-emerald-700" : "text-zinc-900")}>
                  {d.amount_after_tax === null ? t("Not available") : money(d.amount_after_tax)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** One way to buy the room: meals, cancellation, what is paid when, price. */
export function RateBox({ rt, plan, mealPlan, hasMeals, mealName, guests, nights, terms, on, best, disabled, stay, onSelect, onDetails, onPickDates }: {
  rt: Room
  plan: Plan
  mealPlan?: MealPlan
  /** The hotel sells meal plans at all. */
  hasMeals: boolean
  mealName: string
  guests: string
  nights: number
  terms: Terms | null
  on: boolean
  best: boolean
  disabled: boolean
  stay: StayQuery
  onSelect: () => void
  onDetails: () => void
  onPickDates: (checkIn: string, checkOut: string) => void
}) {
  const { t } = useT()
  const [nearby, setNearby] = useState(false)
  const due = plan.advance_due || 0
  return (
    <li className={"rounded-2xl border p-4 transition md:p-5 " + (on ? "border-brand-600 ring-1 ring-brand-600" : "border-zinc-200")}>
      <div className="flex flex-col gap-3 md:flex-row md:gap-6">
        <div className="min-w-0 flex-1 space-y-2.5">
          {best && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
              <Check className="size-3.5" aria-hidden />{t("Lowest price")}
            </span>
          )}
          <h4 className="booking-name text-lg font-semibold leading-snug text-zinc-900">{plan.rate_plan ? `${localName(rt.room_type_name)} – ${mealName}` : mealName}</h4>
          <p className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-2.5 py-1 text-sm text-zinc-700">
            <Users className="size-4" aria-hidden />{guests}
          </p>
          {hasMeals && (mealPlan || plan.meal_plan === "") && <MealsLine plan={mealPlan} />}
          <CancelLine terms={terms} />
          <p className="flex items-center gap-1.5 text-sm text-zinc-600">
            <Wallet className="size-4 shrink-0" aria-hidden />
            {due > 0 ? t("{amount} due now", { amount: money(due) }) : t("Pay at the property")}
          </p>
        </div>
        <div className={"flex items-end justify-between gap-x-2.5 gap-y-2 rounded-xl p-3 max-md:flex-wrap max-md:border max-md:border-brand-100 max-md:bg-brand-50 md:flex-col md:justify-start md:p-0"}>
          {/* a long price takes the row and moves the button below it */}
          <div className="max-md:flex-[1_1_7rem]"><Price plan={plan} nights={nights} /></div>
          <SelectButton on={on} disabled={disabled} onClick={onSelect} className="shrink-0 max-md:px-4" />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button type="button" className={textLink} onClick={onDetails}>
          {t("Rate details")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
        </button>
        <button type="button" className={textLink} aria-expanded={nearby} onClick={() => setNearby((v) => !v)}>
          <CalendarDays className="size-4" aria-hidden />
          {t("Prices on other dates")}
          <ChevronDown className={"size-4 transition " + (nearby ? "rotate-180" : "")} aria-hidden />
        </button>
      </div>
      {nearby && <NearbyPrices room={rt.name} plan={plan} stay={stay} onPick={onPickDates} />}
    </li>
  )
}

const Row = ({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) => (
  <div className={"flex items-baseline justify-between gap-4 " + (strong ? "border-t border-dashed border-zinc-300 pt-3 text-lg font-semibold text-zinc-900" : "text-sm text-zinc-700")}>
    <dt>{label}</dt>
    <dd className="whitespace-nowrap tabular-nums">{children}</dd>
  </div>
)

/** The total in its parts, as the server split them. */
export function PriceLines({ plans, total, children }: { plans: Plan[]; total: string; children?: ReactNode }) {
  const { t } = useT()
  const sum = (f: (p: Plan) => number) => plans.reduce((s, p) => s + f(p), 0)
  const all = sum((p) => p.amount_after_tax)
  const known = plans.every((p) => p.before_taxes !== undefined && p.taxes_and_fees !== undefined)
  // every plan's own saving: a promo code, an early or a last-minute discount
  const saved = sum((p) => (p.list_amount && p.list_amount > p.amount_after_tax ? p.list_amount - p.amount_after_tax : 0))
  return (
    <dl className="space-y-3">
      {known && <Row label={t("Stay charges")}>{money(sum((p) => p.before_taxes ?? 0))}</Row>}
      {known && <Row label={t("Taxes and fees")}>{money(sum((p) => p.taxes_and_fees ?? 0))}</Row>}
      {children}
      <Row strong label={total}>{money(all)}</Row>
      {saved > 0 && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
          {t("You save {amount}", { amount: money(saved) })}
        </p>
      )}
    </dl>
  )
}

export function RateDetails({ rt, plan, result, mealPlan, hasMeals, mealName, nights, pets, terms, bookedDay, arrivalDay, untilDay, onClose }: {
  rt: Room
  plan: Plan
  result?: StayResult
  mealPlan?: MealPlan
  /** The hotel sells meal plans at all. */
  hasMeals: boolean
  mealName: string
  nights: number
  pets: number
  terms: Terms | null
  bookedDay: string
  arrivalDay: string
  untilDay: string | null
  onClose: () => void
}) {
  const { t, tn } = useT()
  const due = plan.advance_due || 0
  const q = result?.quote
  return (
    <Popup title={t("Rate details")} onClose={onClose}>
      <p className="text-sm text-zinc-600">{localName(rt.room_type_name)}</p>
      <h3 className="mt-0.5 text-xl font-semibold text-zinc-900">{mealName}</h3>
      {hasMeals && (mealPlan || plan.meal_plan === "") && <MealsLine plan={mealPlan} className="mt-3" />}

      {terms && (
        <section className="mt-6">
          <h4 className="font-semibold text-zinc-900">{t("Cancellation")}</h4>
          {terms.free && untilDay && terms.after ? (
            <div className="mt-4">
              <div className="flex h-2 overflow-hidden rounded-full" aria-hidden>
                <span className="flex-[3] bg-emerald-600" /><span className="flex-1 bg-amber-500" />
              </div>
              <div className="mt-2 flex justify-between gap-2 text-xs text-zinc-600">
                <span>{t("Today")}<br /><b className="font-semibold text-zinc-900">{bookedDay}</b></span>
                <span className="ms-auto me-6 text-center"><br /><b className="font-semibold text-zinc-900">{untilDay}</b></span>
                <span className="text-end">{t("Check-in")}<br /><b className="font-semibold text-zinc-900">{arrivalDay}</b></span>
              </div>
              <ul className="mt-3 space-y-1.5 text-sm text-zinc-700">
                <li className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-emerald-600" />{terms.text}</li>
                <li className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-amber-500" />{t("After that: {terms}", { terms: terms.after })}</li>
              </ul>
            </div>
          ) : (
            <div className="mt-2"><CancelLine terms={terms} /></div>
          )}
        </section>
      )}

      <section className="mt-6">
        <h4 className="mb-3 font-semibold text-zinc-900">{t("Price")}</h4>
        <PriceLines plans={[plan]} total={tn(nights, "Total for {n} night", "Total for {n} nights")} />
        <ul className="mt-3 space-y-1 text-xs text-zinc-500">
          <li>{t("{amount} per night", { amount: money(plan.amount_after_tax / nights) })}</li>
          {(q?.cleaning_fee || 0) > 0 && <li>{t("Includes {amount} cleaning fee", { amount: money(q?.cleaning_fee || 0) })}</li>}
          {(q?.pet_charge || 0) > 0 && <li>{tn(pets, "Includes {amount} for {n} pet", "Includes {amount} for {n} pets", { amount: money(q?.pet_charge || 0) })}</li>}
        </ul>
      </section>

      <section className="mt-6">
        <h4 className="mb-2 font-semibold text-zinc-900">{t("Payment")}</h4>
        <ul className="space-y-1.5 text-sm text-zinc-700">
          <li className="flex items-center gap-2"><Wallet className="size-4" aria-hidden />{due > 0 ? t("{amount} due now", { amount: money(due) }) : t("No payment today, pay at the property")}</li>
          {(q?.totals?.deposit_required || 0) > 0 && (
            <li className="flex items-center gap-2"><Info className="size-4" aria-hidden />{t("Refundable deposit of {amount}, payable separately", { amount: money(q?.totals?.deposit_required || 0) })}</li>
          )}
        </ul>
      </section>
    </Popup>
  )
}

export function RoomFacts({ rt }: { rt: Room }) {
  const { t, tn } = useT()
  return (
    <ul className="space-y-2 text-sm text-zinc-700">
      <li className="flex items-center gap-2">
        <Users className="size-4 shrink-0 text-zinc-500" aria-hidden />
        {rt.max_total_occupants
          ? t("Up to {n} guests", { n: rt.max_total_occupants })
          : rt.children_capacity > 0
            ? tn(rt.children_capacity, "Sleeps {adults} adults and {n} child", "Sleeps {adults} adults and {n} children", { adults: rt.adults_capacity })
            : t("Up to {n} adults", { n: rt.adults_capacity })}
      </li>
      {highlightsOf(rt).map(({ icon: Icon, text }) => (
        <li key={text} className="flex items-center gap-2"><Icon className="size-4 shrink-0 text-zinc-500" aria-hidden />{text}</li>
      ))}
    </ul>
  )
}

export function RoomDetails({ rt, onClose, onPhotos }: { rt: Room; onClose: () => void; onPhotos: (photos: Photo[], start: number) => void }) {
  const { t } = useT()
  const wide = useWide()
  const photos = imagesOf(rt.media)
  return (
    <Popup title={localName(rt.room_type_name)} onClose={onClose} size="lg">
      <div className={photos.length ? "grid gap-6 md:grid-cols-[3fr_2fr]" : ""}>
        {photos.length > 0 && (
          <div className="grid grid-cols-4 gap-2 self-start">
            {photos.slice(0, wide ? 9 : 5).map((ph, i) => (
              <button key={ph.url + i} type="button" onClick={() => onPhotos(photos, i)}
                aria-label={t("Open photo {n} of {name}", { n: i + 1, name: localName(rt.room_type_name) })}
                className={"overflow-hidden rounded-xl bg-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 " + (i === 0 ? "col-span-4 aspect-[16/10]" : "aspect-square")}>
                <img src={ph.url} alt="" className="size-full object-cover" loading="lazy" />
              </button>
            ))}
          </div>
        )}
        <div className="space-y-5">
          <RoomFacts rt={rt} />
          {rt.description && <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-600">{rt.description}</p>}
          {rt.amenities.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold text-zinc-900">{t("Amenities")}</h3>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm text-zinc-700">
                {rt.amenities.map((a) => (
                  <li key={a} className="flex items-center gap-1.5"><Check className="size-4 shrink-0 text-brand-600" aria-hidden />{translate(a)}</li>
                ))}
              </ul>
            </div>
          )}
          {rt.listing_slug && (
            <Link to={`/stay/${rt.listing_slug}`} className={textLink}>
              {t("View listing")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
            </Link>
          )}
        </div>
      </div>
    </Popup>
  )
}
