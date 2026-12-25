import { useState, type ReactNode } from "react"
import { AlertCircle, ArrowRight, BedDouble, Check, ChevronLeft, ChevronRight } from "lucide-react"
import { localName, t as translate, useT } from "../../lib/i18n"
import PhoneInput from "../PhoneInput"
import PrivacyNotice from "../PrivacyNotice"
import { pill } from "./Popup"
import { CancelLine, PriceLines, type Room, type Terms } from "./rates"
import { imagesOf, money, type Plan, type Showcase } from "./shared"

export interface GuestForm {
  first_name: string
  last_name: string
  phone: string
  email: string
  special_requests: string
  marketing_consent: number
}

/** One chosen room on the summary. */
export interface ChosenRoom {
  key: string
  rt?: Room
  title: string
  meal: string
  guests: string
  plan: Plan
  terms: Terms | null
  error?: string | null
  reservation?: string
}

export const card = "rounded-2xl border border-zinc-200 bg-white"
export const inputCls =
  "h-12 w-full rounded-lg border border-zinc-300 bg-white px-3.5 text-base text-zinc-900 focus:outline-2 focus:outline-offset-1 focus:outline-brand-600"

export function Field({ label, required, children, wide }: { label: string; required?: boolean; children: ReactNode; wide?: boolean }) {
  return (
    <label className={"block " + (wide ? "md:col-span-2" : "")}>
      <span className="mb-1.5 block text-sm font-medium text-zinc-700">{label}{required && <span className="text-rose-700" aria-hidden> *</span>}</span>
      {children}
    </label>
  )
}

export function Steps({ onBack }: { onBack?: () => void }) {
  const { t } = useT()
  const dot = "flex size-6 items-center justify-center rounded-full text-xs font-semibold"
  return (
    <div className="mb-4 flex items-center justify-between gap-3 md:grid md:grid-cols-[1fr_auto_1fr]">
      {onBack ? (
        <button type="button" onClick={onBack} className={pill.outline + " justify-self-start px-4"}>
          <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          <span className="md:hidden">{t("Rooms")}</span><span className="max-md:hidden">{t("Back to rooms")}</span>
        </button>
      ) : <span />}
      <ol className="flex items-center gap-2 text-sm text-zinc-900">
        <li className="flex items-center gap-1.5"><span className={dot + " border border-zinc-900"}><Check className="size-3.5" aria-hidden /></span><span className={onBack ? "max-md:sr-only" : ""}>{t("Rooms")}</span></li>
        <li aria-hidden className="h-px w-4 bg-zinc-300 md:w-8" />
        <li className="flex items-center gap-1.5 font-semibold" aria-current="step">
          <span className={dot + " bg-zinc-900 text-white"}>{onBack ? 2 : <Check className="size-3.5" aria-hidden />}</span>{t("Confirm booking")}
        </li>
      </ol>
      <span className="max-md:hidden" />
    </div>
  )
}

function StaySummary({ rooms, from, to, nights, promo, onChange, children, due }: {
  rooms: ChosenRoom[]
  from: string
  to: string
  nights: string
  promo: ReactNode
  onChange: () => void
  children?: ReactNode
  due: number
}) {
  const { t } = useT()
  return (
    <section className={card}>
      <h2 className="px-5 pt-4 text-xl font-semibold text-zinc-900">{t("Your stay")}</h2>
      <p className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-5 py-3 text-sm text-zinc-800">
        {from}<ArrowRight className="size-3.5 text-zinc-500 rtl:rotate-180" aria-label={t("to")} />{to}
        <span className="rounded-full border border-zinc-200 bg-zinc-100 px-2.5 py-0.5 text-xs">{nights}</span>
      </p>
      <ul className="space-y-3 p-5">
        {rooms.map((r) => {
          const photo = r.rt && imagesOf(r.rt.media)[0]
          return (
            <li key={r.key} className={"rounded-xl border p-3 " + (r.error ? "border-rose-300 bg-rose-50" : "border-zinc-200 bg-zinc-50")}>
              <div className="flex gap-3">
                {photo
                  ? <img src={photo.url} alt="" className="size-20 shrink-0 rounded-lg object-cover" />
                  : <span className="flex size-20 shrink-0 items-center justify-center rounded-lg bg-zinc-200/60"><BedDouble className="size-7 text-zinc-400" aria-hidden /></span>}
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-zinc-900">{r.title}</p>
                    <button type="button" onClick={onChange} className="shrink-0 text-sm font-semibold text-brand-ink underline-offset-4 hover:underline">{t("Change")}</button>
                  </div>
                  <p className="booking-name text-zinc-600">{r.meal}</p>
                  <p className="text-zinc-600">{r.guests}</p>
                  {rooms.length > 1 && <p className="font-semibold tabular-nums text-zinc-900">{money(r.plan.amount_after_tax)}</p>}
                </div>
              </div>
              <div className="mt-2"><CancelLine terms={r.terms} /></div>
              {r.error && <p role="alert" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-rose-700"><AlertCircle className="size-4 shrink-0" aria-hidden />{translate(r.error)}</p>}
            </li>
          )
        })}
      </ul>
      <div className="border-t border-zinc-200 p-5">
        <PriceLines plans={rooms.map((r) => r.plan)} total={t("Total")}>{promo}</PriceLines>
        {due > 0 && <p className="mt-2 flex justify-between text-sm font-medium text-zinc-700"><span>{t("Due now")}</span><span className="tabular-nums">{money(due)}</span></p>}
        {children}
      </div>
    </section>
  )
}

export function Checkout({ data, rooms, from, to, nights, promo, form, setForm, addons, setAddons, error, busy, waiting, cta, due, onBack, onSubmit }: {
  data: Showcase
  rooms: ChosenRoom[]
  from: string
  to: string
  nights: string
  promo: ReactNode
  form: GuestForm
  setForm: (f: GuestForm) => void
  addons: Record<string, number>
  setAddons: (f: (a: Record<string, number>) => Record<string, number>) => void
  error: string | null
  busy: boolean
  waiting: boolean
  cta: string
  due: number
  onBack: () => void
  onSubmit: () => void
}) {
  const { t } = useT()
  const [notes, setNotes] = useState(!!form.special_requests)
  const [agreed, setAgreed] = useState(false)
  const p = data.property
  const set = (patch: Partial<GuestForm>) => setForm({ ...form, ...patch })
  const ready = !busy && !waiting && agreed && !!form.first_name.trim() && !!form.last_name.trim() && !!form.phone.trim()
  const total = rooms.reduce((s, r) => s + r.plan.amount_after_tax, 0)
  const addonTotal = data.experiences.reduce((s, e) => s + (addons[e.name] || 0) * (e.levy_gross ?? e.price), 0)
  const pay = p.payment_mode === "Full online"
    ? [t("Pay online"), t("The full amount is paid online to confirm this booking.")]
    : p.payment_mode === "Advance percent"
      ? [t("Pay part now"), t("A {percent}% advance is collected to confirm; the rest is paid at the hotel.", { percent: p.advance_percent })]
      : p.payment_mode === "Registration fee"
        ? [t("Pay part now"), t("A registration fee of {amount} is collected to confirm; the rest is paid at the hotel.", { amount: money(p.registration_fee) })]
        : [t("Pay at the property"), t("No payment today, pay at the property")]
  const policies = ([[t("House Rules"), p.house_rules], [t("Pets Policy"), p.pets_policy], [t("Children & Extra Beds"), p.children_policy], [t("Extra Bed Policy"), p.extra_bed_policy]] as const).filter(([, v]) => v)
  const button = <>{busy ? t("Booking…") : cta}</>

  return (
    <>
      <Steps onBack={onBack} />
      <form id="guest-details" className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 pb-28 md:pb-0 lg:grid-cols-[minmax(0,1fr)_27rem]"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) onSubmit()
        }}>
        <div className="lg:order-2 lg:sticky lg:top-4 xl:top-[6.25rem]">
          <StaySummary rooms={rooms} from={from} to={to} nights={nights} promo={promo} onChange={onBack} due={due} />
        </div>
        <section className={card + " lg:order-1"}>
          <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-5 py-4">
            <h2 className="text-xl font-semibold text-zinc-900">{t("Your details")}</h2>
            <p className="text-sm text-zinc-500 max-md:hidden">{t("Fields marked * are required")}</p>
          </div>
          <div className="space-y-7 p-5">
            <div className="grid gap-5 md:grid-cols-2">
              <Field label={t("First name")} required>
                <input className={inputCls} value={form.first_name} autoComplete="given-name" required onChange={(e) => set({ first_name: e.target.value })} />
              </Field>
              <Field label={t("Last name")} required>
                <input className={inputCls} value={form.last_name} autoComplete="family-name" required onChange={(e) => set({ last_name: e.target.value })} />
              </Field>
              <div>
                <span className="mb-1.5 block text-sm font-medium text-zinc-700">{t("Mobile number")}<span className="text-rose-700" aria-hidden> *</span></span>
                <PhoneInput value={form.phone} country={p.country} onChange={(phone) => set({ phone })} />
              </div>
              <Field label={t("Email (optional)")}>
                <input className={inputCls} type="email" dir="ltr" autoComplete="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
              </Field>
              {notes ? (
                <Field label={t("Special requests")} wide>
                  <textarea className={inputCls + " h-auto py-2.5"} rows={3} value={form.special_requests} onChange={(e) => set({ special_requests: e.target.value })} />
                </Field>
              ) : (
                <button type="button" onClick={() => setNotes(true)} className="inline-flex min-h-9 items-center gap-1 justify-self-start text-sm font-semibold text-brand-ink hover:underline">
                  {t("Special requests")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                </button>
              )}
            </div>

            {data.experiences.length > 0 && (
              <div>
                <h3 className="mb-3 font-semibold text-zinc-900">{t("Add experiences")}</h3>
                <div className="grid gap-2 md:grid-cols-2">
                  {data.experiences.map((exp) => {
                    const qty = addons[exp.name] || 0
                    const step = "size-9 rounded-full border border-zinc-300 bg-white text-lg leading-none text-zinc-700 hover:border-brand-600"
                    return (
                      <div key={exp.name} className={"flex items-center gap-3 rounded-xl border p-2.5 " + (qty ? "border-brand-600 bg-brand-50" : "border-zinc-200")}>
                        {exp.image_url && <img src={exp.image_url} alt="" loading="lazy" className="size-12 shrink-0 rounded-lg object-cover" />}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-zinc-900">{localName(exp.experience_name)}</p>
                          <p className="text-xs text-zinc-500">{money(exp.levy_gross ?? exp.price)}{exp.duration ? `, ${exp.duration}` : ""}{exp.category ? ` · ${translate(exp.category)}` : ""}</p>
                        </div>
                        {qty ? (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button type="button" className={step} aria-label={t("Remove one")} onClick={() => setAddons((a) => ({ ...a, [exp.name]: qty - 1 }))}>−</button>
                            <span className="w-5 text-center text-sm tabular-nums">{qty}</span>
                            <button type="button" className={step} aria-label={t("Add one")} onClick={() => setAddons((a) => ({ ...a, [exp.name]: qty + 1 }))}>+</button>
                          </div>
                        ) : (
                          <button type="button" className={pill.outline + " min-h-9 px-4"} onClick={() => setAddons((a) => ({ ...a, [exp.name]: 1 }))}>{t("Add")}</button>
                        )}
                      </div>
                    )
                  })}
                </div>
                {addonTotal > 0 && <p className="mt-2 text-end text-xs text-zinc-500">{t("Experiences: +{amount} · added to your bill at the hotel", { amount: money(addonTotal) })}</p>}
              </div>
            )}

            <div>
              <h3 className="mb-3 font-semibold text-zinc-900">{t("Payment")}</h3>
              <div className="flex gap-3.5 rounded-2xl border-2 border-brand-600 bg-brand-50 p-5">
                <span className="mt-1 size-4.5 shrink-0 rounded-full border-[5px] border-brand-600 bg-white" aria-hidden />
                <div><p className="text-lg font-semibold leading-tight text-zinc-900">{pay[0]}</p><p className="mt-1 text-sm text-zinc-600">{pay[1]}</p></div>
              </div>
              {(p.security_deposit_amount || 0) > 0 && (
                <p className="mt-2 text-xs text-zinc-500">{t("A refundable security deposit of {amount} may be collected separately.", { amount: money(p.security_deposit_amount) })}</p>
              )}
            </div>

            <div className="space-y-3 text-sm text-zinc-700">
              <label className="flex items-start gap-2.5">
                <input type="checkbox" required className="mt-0.5 size-4.5 shrink-0 accent-brand-600" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                <span>{t("I have read and agree to the hotel's policies")}<span className="text-rose-700" aria-hidden> *</span></span>
              </label>
              <details className="ms-7 text-sm text-zinc-600">
                <summary className="cursor-pointer font-semibold text-brand-ink">{t("Read the policies")}</summary>
                <ul className="mt-2 space-y-2">
                  <li>{t("Check-in from {in}, check-out by {out}", { in: p.checkin_time?.slice(0, 5), out: p.checkout_time?.slice(0, 5) })}</li>
                  {rooms.filter((r, i) => r.terms && rooms.findIndex((x) => x.terms?.text === r.terms?.text) === i).map((r) => (
                    <li key={r.key}>{r.terms!.text}{r.terms!.after ? `. ${t("After that: {terms}", { terms: r.terms!.after })}` : ""}</li>
                  ))}
                  {p.has_cancellation_tiers && <li>{t("Cancellation")}: {t("According to the property policy")}</li>}
                  {policies.map(([label, v]) => <li key={label}><b className="font-medium text-zinc-900">{label}</b><p className="whitespace-pre-line">{v}</p></li>)}
                </ul>
              </details>
              <label className="flex items-start gap-2.5">
                <input type="checkbox" className="mt-0.5 size-4.5 shrink-0 accent-brand-600" checked={Boolean(form.marketing_consent)} onChange={(e) => set({ marketing_consent: e.target.checked ? 1 : 0 })} />
                {t("Send me offers on WhatsApp. Reply STOP at any time to opt out.")}
              </label>
              <PrivacyNotice propertyName={localName(p.property_name)} contact={p.privacy_contact} retentionMonths={p.guest_retention_months} />
            </div>

            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                <AlertCircle className="size-4 shrink-0" aria-hidden /><span>{translate(error)}</span>
              </div>
            )}
            <button type="submit" disabled={!ready} className={pill.solid + " min-h-12 w-full text-base max-md:hidden"}>{button}</button>
          </div>
        </section>
      </form>
      <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-4 border-t border-zinc-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold leading-tight tabular-nums text-zinc-900">{money(total)}</p>
          <p className="text-xs text-zinc-500">{t("Taxes and fees included")}</p>
        </div>
        <button type="submit" form="guest-details" disabled={!ready} className={pill.solid}>{button}</button>
      </div>
    </>
  )
}

export interface Booked {
  reservation: string
  reservations?: string[]
  group_booking?: string
  amount: number
  advance_due: number
  balance_at_hotel: number
  status: string
}

export function Confirmation({ done, rooms, dates, isStr, onDone }: { done: Booked; rooms: ChosenRoom[]; dates: string; isStr: boolean; onDone: () => void }) {
  const { t } = useT()
  const requested = done.status === "Requested"
  const rows: [string, ReactNode][] = [
    ...rooms.map((r): [string, ReactNode] => [
      isStr ? t("Listing") : t("Room"),
      <span key={r.key}>{r.title}<span className="booking-name block font-normal text-zinc-600">{r.meal} · {r.guests}</span>
        {rooms.length > 1 && r.reservation && <span className="block font-mono text-xs font-normal text-zinc-500">{r.reservation}</span>}</span>,
    ]),
    [t("Dates"), dates],
    [t("Total"), money(done.amount)],
    ...(done.advance_due > 0 ? [[t("Due now"), money(done.advance_due)] as [string, ReactNode]] : []),
    ...(done.balance_at_hotel > 0 ? [[t("Pay at the property"), money(done.balance_at_hotel)] as [string, ReactNode]] : []),
  ]
  return (
    <>
      <Steps />
      <section role="status" className={card + " mx-auto max-w-xl p-6 text-center md:p-10"}>
        <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-50"><Check className="size-8 text-emerald-700" aria-hidden /></span>
        <h2 className="mt-4 text-2xl font-semibold text-zinc-900">{requested ? t("Request sent") : t("Booking confirmed")}</h2>
        <p className="mt-4 text-sm text-zinc-500">{t("Booking reference")}</p>
        <p className="booking-name text-2xl font-semibold text-zinc-900"><bdi>{done.group_booking || done.reservation}</bdi></p>
        <dl className="mt-6 divide-y divide-zinc-200 rounded-xl border border-zinc-200 px-5 text-start text-sm">
          {rows.map(([label, value], i) => (
            <div key={i} className="flex justify-between gap-4 py-3"><dt className="shrink-0 text-zinc-500">{label}</dt><dd className="text-end font-medium text-zinc-900">{value}</dd></div>
          ))}
        </dl>
        <p className="mt-5 text-sm leading-relaxed text-zinc-600">
          {done.status === "Pending Payment" ? `${t("Your rooms are held until the advance is received.")} ` : ""}
          {requested
            ? t("Your request goes to the property to confirm.")
            : t("We've saved your number; the front desk will reach out with payment details and before arrival.")}
        </p>
        <button type="button" onClick={onDone} className={pill.solid + " mt-6 w-full"}>{t("Done")}</button>
      </section>
    </>
  )
}
