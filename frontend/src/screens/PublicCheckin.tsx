import { useEffect, useState } from "react"
import PrivacyNotice, { setPrivacyTerms } from "../components/PrivacyNotice"
import { ArrowRight, CalendarDays, Check, ChevronDown, Clock, Plus, Users } from "lucide-react"
import { useParams } from "react-router-dom"
import { call } from "../lib/api"
import { card, Field, inputCls } from "../components/booking/Checkout"
import { PlainHeader, useStayText } from "../components/booking/page"
import { pill } from "../components/booking/Popup"
import { SignaturePad } from "../components/SignaturePad"
import { IdDocumentField } from "../components/IdDocumentField"
import NationalityList from "../components/NationalityList"
import { normalizeNationality } from "../lib/nationalities"
import { GuestLaundryCard } from "./laundry/GuestLaundryCard"
import { GuestSelfServiceCard } from "./GuestSelfServiceCard"
import { accentVars } from "../lib/accents"
import { adoptUiLocale } from "../lib/money"
import { useT, t as translate, localName, setHotelNames } from "../lib/i18n"
import { adoptGuestLanguage } from "../lib/dir"
import { GuestOrderCard } from "./GuestOrderCard"


/** Downscale a picked/captured photo so the upload stays small (max edge
 * 1600px, JPEG) - phone camera originals are 5-12 MB otherwise. */
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const max = 1600
      const scale = Math.min(1, max / Math.max(img.width, img.height))
      const canvas = document.createElement("canvas")
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL("image/jpeg", 0.85))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unreadable image")) }
    img.src = url
  })
}

function DocCapture(props: {
  title: string
  note: string
  value: string
  onChange: (v: string) => void
  onFile: (f: File) => Promise<string>
  hasExisting?: boolean
}) {
  const { title, note, value, onChange, onFile, hasExisting } = props
  const { t } = useT()
  return (
    <div className="rounded-xl border border-zinc-200 p-4">
      <span className="block text-sm font-semibold text-zinc-900">{translate(title)}</span>
      <p className="mb-3 mt-0.5 text-xs text-zinc-500">{note}</p>
      {hasExisting && !value && (
        <p className="mb-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
          ✓ {t("We already have this from your last visit - we'll use it. Add a photo below only to replace it with a newer one.")}
        </p>
      )}
      {value ? (
        <div className="flex items-center gap-3">
          <img src={value} alt={translate(title)} className="h-20 rounded-lg border border-zinc-200 object-cover" />
          <button type="button" className="text-sm font-medium text-rose-600 hover:underline"
            onClick={() => onChange("")}>
            {t("Remove & retake")}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <label className={pill.solid + " cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-600"}>
            {t("Take photo")}
            <input type="file" accept="image/*" capture="environment" className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) onChange(await onFile(f))
              }} />
          </label>
          <label className={pill.outline + " cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-600"}>
            {t("Upload image")}
            <input type="file" accept="image/*" className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) onChange(await onFile(f))
              }} />
          </label>
        </div>
      )}
    </div>
  )
}

interface Info {
  /** ID documents the property's country accepts (its localization pack). */
  id_types: string[]
  /** a help line per ID type from the pack (which copy is fine) */
  id_type_hints?: Record<string, string>
  default_nationality?: string
  property: {
    property_name: string
    logo_url: string | null
    brand_accent?: string | null
    city: string
    checkin_time: string
    phone: string | null
    house_rules: string | null
    pets_policy: string | null
    children_policy: string | null
    extra_bed_policy: string | null
    id_retention: string
    privacy_contact?: string | null
    guest_retention_months?: number | null
  }
  stay: {
    reservation: string
    room_type: string
    check_in_date: string
    check_out_date: string
    nights: number
    adults: number
    children: number
    status: string
  }
  guest: {
    full_name: string
    phone: string | null
    email: string | null
    id_type: string | null
    has_id_file?: boolean
    has_address_file?: boolean
    nationality: string | null
    has_id_document: boolean
    id_document_on: string
  }
  /** the others staying, as named at booking (name and age only). A locked
   *  row was confirmed by the desk and cannot be changed here. */
  occupants?: { row: string; full_name: string; age: number | null; has_id: boolean; locked: boolean }[]
}

interface Companion {
  row?: string
  locked: boolean
  full_name: string
  age: string
  id_type: string
  id_number: string
  has_id: boolean
}

export default function PublicCheckin() {
  const { token } = useParams()
  const { t, tn } = useT()
  const { fmtDay, partyLabel } = useStayText()
  // a guest's phone speaks their language: follow it until they choose
  useEffect(() => adoptGuestLanguage(), [])
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [form, setForm] = useState({
    id_type: "", id_number: "", email: "", nationality: "",
    address_line: "", city: "", eta: "", special_requests: "",
  })
  const [signature, setSignature] = useState("")
  const [addrImage, setAddrImage] = useState("") // data-URL of the address proof
  const [consent, setConsent] = useState(false)
  const [idUploaded, setIdUploaded] = useState(false)
  // everyone else staying in the room: named at booking, or added here
  const [others, setOthers] = useState<Companion[]>([])
  const setOther = (i: number, patch: Partial<Companion>) =>
    setOthers((os) => os.map((o, j) => (j === i ? { ...o, ...patch } : o)))

  useEffect(() => {
    if (!token) return
    call<Info>("kamra.public_api.precheckin_info", { token })
      .then((i) => {
        adoptUiLocale((i as unknown as { ui_locale?: { currency_symbol?: string; locale?: string } }).ui_locale)
        setPrivacyTerms((i as unknown as { ui_locale?: { privacy_authority?: string } }).ui_locale)
        setHotelNames((i as unknown as { arabic_names?: Record<string, string> }).arabic_names ?? {})
        setInfo(i)
        setForm((f) => ({
          ...f,
          email: i.guest.email ?? "",
          id_type: i.guest.id_type || i.id_types[0] || "",
          nationality: i.guest.nationality ?? i.default_nationality ?? "",
        }))
        // a boolean, never a URL - the guest can't be shown their own photo
        // back (Frappe refuses a Guest session any private file), so after a
        // reload this is all we can honestly say
        setIdUploaded(i.guest.has_id_document)
        setOthers((i.occupants ?? []).map((o) => ({
          row: o.row, locked: o.locked,
          full_name: o.full_name, age: o.age != null ? String(o.age) : "",
          id_type: i.id_types[0] ?? "", id_number: "", has_id: o.has_id,
        })))
        if (i.stay.status === "Submitted") setDone(true)
      })
      .catch(() => setError(t("This check-in link isn't valid. Please contact the hotel.")))
  }, [token])

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await call("kamra.public_api.precheckin_submit", {
        token, ...form, nationality: normalizeNationality(form.nationality),
        signature, consent: consent ? 1 : 0,
        address_image: addrImage || "",
        occupants: JSON.stringify(
          others.filter((o) => o.full_name.trim()).map((o) => ({
            row: o.row, full_name: o.full_name.trim(), age: o.age,
            id_type: o.id_number.trim() ? o.id_type : "", id_number: o.id_number.trim(),
          })),
        ),
      })
      setDone(true)
    } catch {
      setError(t("Couldn't save - please check the details and try again."))
    } finally {
      setBusy(false)
    }
  }

  if (error && !info)
    return (
      <div className="booking-page flex min-h-screen items-center justify-center bg-zinc-100 px-4">
        <div className={card + " max-w-md p-8 text-center"}>
          <CalendarDays className="mx-auto size-10 text-zinc-400" aria-hidden />
          <p className="mt-4 text-zinc-700">{translate(error)}</p>
        </div>
      </div>
    )
  if (!info)
    return (
      <div className="booking-page min-h-screen bg-zinc-100" aria-busy="true" aria-label={t("Loading…")}>
        <div className="h-[72px] bg-white shadow-sm" />
        <div className="mx-auto max-w-[1100px] animate-pulse space-y-4 px-4 py-6 md:px-5"><div className="h-40 rounded-2xl bg-white" /><div className="h-96 rounded-2xl bg-white" /></div>
      </div>
    )

  const { property: p, stay, guest } = info
  const policies = ([
    [t("House Rules"), p.house_rules], [t("Pets Policy"), p.pets_policy],
    [t("Children Policy"), p.children_policy], [t("Extra Bed Policy"), p.extra_bed_policy],
  ] as const).filter(([, v]) => v)
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const section = card + " space-y-5 p-5"
  const h2 = "text-xl font-semibold text-zinc-900"

  const summary = (
    <section className={card}>
      <h2 className="px-5 pt-4 text-xl font-semibold text-zinc-900">{t("Your stay")}</h2>
      <p className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-5 py-3 text-sm text-zinc-800">
        {fmtDay(stay.check_in_date)}<ArrowRight className="size-3.5 text-zinc-500 rtl:rotate-180" aria-label={t("to")} />{fmtDay(stay.check_out_date)}
        <span className="rounded-full border border-zinc-200 bg-zinc-100 px-2.5 py-0.5 text-xs">{tn(stay.nights, "{n} night", "{n} nights")}</span>
      </p>
      <div className="space-y-2 p-5 text-sm text-zinc-700">
        <p className="text-base font-semibold text-zinc-900">{localName(stay.room_type)}</p>
        <p>{guest.full_name}</p>
        <p className="flex items-center gap-2"><Users className="size-4 shrink-0 text-zinc-500" aria-hidden />{partyLabel(stay)}</p>
        <p className="flex items-center gap-2"><Clock className="size-4 shrink-0 text-zinc-500" aria-hidden />{t("Rooms ready from {time}", { time: p.checkin_time.slice(0, 5) })}</p>
        <p className="flex justify-between gap-4 border-t border-zinc-200 pt-3"><span className="text-zinc-500">{t("Booking reference")}</span><bdi className="font-medium text-zinc-900">{stay.reservation}</bdi></p>
      </div>
      {policies.length > 0 && (
        <details className="group border-t border-zinc-200 px-5 py-3.5 text-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold text-brand-700 [&::-webkit-details-marker]:hidden">
            {t("View Hotel House Rules & Policies")}<ChevronDown className="size-4 shrink-0 transition group-open:rotate-180" aria-hidden />
          </summary>
          <dl className="mt-3 space-y-3 text-zinc-600">
            {policies.map(([label, v]) => <div key={label}><dt className="font-medium text-zinc-900">{label}</dt><dd className="whitespace-pre-line">{v}</dd></div>)}
          </dl>
        </details>
      )}
    </section>
  )

  const people = (
    <section className={section}>
      <div>
        <h2 className={h2}>{t("People staying with you")}</h2>
        <p className="mt-1 text-sm text-zinc-600">{t("Add everyone else in your room. Adults need an ID number; for children, name and age are enough.")}</p>
      </div>
      {others.map((o, i) => (
        <div key={i} className="grid gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 sm:grid-cols-2">
          <Field label={t("Full name")}>
            <input className={inputCls} readOnly={o.locked} value={o.full_name} onChange={(e) => setOther(i, { full_name: e.target.value })} />
          </Field>
          <Field label={t("Age")}>
            <input className={inputCls} inputMode="numeric" readOnly={o.locked} value={o.age}
              onChange={(e) => setOther(i, { age: e.target.value.replace(/\D/g, "").slice(0, 3) })} />
          </Field>
          <Field label={t("ID type")}>
            <select className={inputCls} value={o.id_type} onChange={(e) => setOther(i, { id_type: e.target.value })}>
              {info.id_types.map((x) => <option key={x} value={x}>{t(x)}</option>)}
            </select>
          </Field>
          <Field label={t("ID number")}>
            <input className={inputCls} placeholder={o.has_id ? t("ID already given") : undefined}
              value={o.id_number} onChange={(e) => setOther(i, { id_number: e.target.value })} />
          </Field>
          {!o.locked && (
            <button type="button" className="min-h-9 justify-self-start text-sm font-medium text-rose-700 hover:underline sm:col-span-2"
              onClick={() => setOthers((os) => os.filter((_, j) => j !== i))}>{t("Remove")}</button>
          )}
        </div>
      ))}
      <button type="button"
        className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-600"
        onClick={() => setOthers((os) => [...os, {
          locked: false, full_name: "", age: "", id_type: info.id_types[0] ?? "", id_number: "", has_id: false,
        }])}>
        <Plus className="size-4" aria-hidden />{t("Add a person")}
      </button>
    </section>
  )

  const steps = (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <section className={section}>
        <div>
          <h2 className={h2}>{t("Your ID")}</h2>
          <p className="mt-1 text-sm text-zinc-600">{t("Save time at the desk - fill your details now, show the ID once on arrival.")}</p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("ID type")}>
            <select className={inputCls} value={form.id_type} onChange={(e) => set({ id_type: e.target.value })}>
              {info.id_types.map((x) => <option key={x} value={x}>{t(x)}</option>)}
            </select>
          </Field>
          <Field label={t("ID number")} required>
            <input className={inputCls} required value={form.id_number} onChange={(e) => set({ id_number: e.target.value })} />
          </Field>
        </div>
        {/* Optional, and it stays optional: the submit button below never
            mentions this. A guest on a locked-down phone or a bad lobby
            connection must still be able to pre-register - gating here
            would just move the queue back to the desk. */}
        <div>
          <IdDocumentField
            method="kamra.public_api.precheckin_upload_id"
            params={{ token }}
            uploaded={idUploaded}
            onUploaded={() => setIdUploaded(true)}
            label={t("Add a photo of your ID (optional)")}
            hint={t("It speeds up arrival. Bring the original card either way.")}
          />
          <p className="mt-2 text-xs text-zinc-500">
            {p.id_retention === "Verify & Discard"
              ? t("Your ID photo is used only to confirm your identity at arrival, and is permanently deleted when you check out. Only hotel staff can see it.")
              : t("Your ID photo is kept with the guest register the hotel is required by law to maintain. Only hotel staff can see it.")}
            {info.id_type_hints?.[form.id_type] && " " + t(info.id_type_hints[form.id_type])}
          </p>
        </div>
        <DocCapture
          title={t("Address proof (optional)")}
          note={t("Only if your address proof is a different document from your ID.")}
          value={addrImage}
          onChange={setAddrImage}
          onFile={fileToDataUrl}
          hasExisting={info.guest.has_address_file}
        />
      </section>

      <section className={section}>
        <h2 className={h2}>{t("Your details")}</h2>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("Email")}>
            <input className={inputCls} type="email" dir="ltr" autoComplete="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
          </Field>
          <Field label={t("Nationality")}>
            <input className={inputCls} value={form.nationality} list="guest-nationalities"
              autoComplete="off" onFocus={(e) => e.target.select()}
              onChange={(e) => set({ nationality: e.target.value })}
              onBlur={(e) => set({ nationality: normalizeNationality(e.target.value) })} />
            <NationalityList id="guest-nationalities" />
          </Field>
          <Field label={t("Address")}>
            <input className={inputCls} value={form.address_line} placeholder={t("Street, area")} onChange={(e) => set({ address_line: e.target.value })} />
          </Field>
          <Field label={t("City")}>
            <input className={inputCls} value={form.city} onChange={(e) => set({ city: e.target.value })} />
          </Field>
          <Field label={t("Arriving around")}>
            <input className={inputCls} value={form.eta} placeholder={t("e.g. 14:30")} onChange={(e) => set({ eta: e.target.value })} />
          </Field>
          <Field label={t("Anything we should know?")} wide>
            <textarea className={inputCls + " h-auto py-2.5"} rows={2} value={form.special_requests} onChange={(e) => set({ special_requests: e.target.value })} />
          </Field>
        </div>
      </section>

      {people}

      <section className={section}>
        <div>
          <h2 className={h2}>{t("Registration card - your signature")}</h2>
          {/* One instrument, widened - not a second checkbox. The notice
              has to cover the ID photo before it's collected, but adding
              another gate to the form whose completion rate is the whole
              point would cost more than it protects. */}
          <p className="mt-1 text-sm text-zinc-600">
            {t("I confirm the details above are correct, agree to the hotel's registration terms and house rules, and consent to the hotel holding a copy of my ID for this stay.")}
          </p>
        </div>
        <SignaturePad onChange={setSignature} />
        <label className="flex items-start gap-2.5 text-sm text-zinc-700">
          <input type="checkbox" required className="mt-0.5 size-4.5 shrink-0 accent-brand-600" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{t("I accept the registration declaration.")}<span className="text-rose-700" aria-hidden> *</span></span>
        </label>
        <PrivacyNotice propertyName={localName(p.property_name)} contact={p.privacy_contact}
          retentionMonths={p.guest_retention_months} idRetention={p.id_retention} collectsId />
        {error && (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{translate(error)}</p>
        )}
        <button type="submit" className={pill.solid + " min-h-12 w-full text-base"} disabled={busy || !form.id_number.trim() || !signature || !consent}>
          {busy ? t("Saving…") : t("Sign & complete check-in")}
        </button>
        <p className="text-center text-xs text-zinc-500">{t("Your details and signature form the guest register required by law.")}</p>
      </section>
    </form>
  )

  return (
    <div className="booking-page min-h-screen bg-zinc-100 text-zinc-900" style={accentVars(p.brand_accent)}>
      <PlainHeader name={p.property_name} logo={p.logo_url} note={t("Online check-in")} />
      <main className="mx-auto grid max-w-[1100px] grid-cols-[minmax(0,1fr)] items-start gap-4 px-4 py-4 pb-10 md:px-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="lg:sticky lg:top-4 lg:order-2">{summary}</div>
        <div className="space-y-4 lg:order-1">
          {/* self-hides unless the reservation is actually Checked In -
              stay.status here is the pre-check-in status, not the stay status */}
          {token && <GuestSelfServiceCard token={token} />}
          {token && <GuestLaundryCard token={token} />}
          {token && <GuestOrderCard token={token} />}
          {done ? (
            <section role="status" className={card + " p-6 text-center md:p-10"}>
              <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-50"><Check className="size-8 text-emerald-700" aria-hidden /></span>
              <h2 className="mt-4 text-2xl font-semibold text-zinc-900">{t("You're checked in online")}</h2>
              <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-zinc-600">
                {t("Skip the paperwork at the desk - just show your ID on arrival and pick up the key. See you soon!")}
              </p>
            </section>
          ) : steps}
        </div>
      </main>
    </div>
  )
}
