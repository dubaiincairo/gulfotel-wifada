import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom"
import { CalendarDays, Camera, Check, ChevronLeft, ChevronRight, ExternalLink, MapPin, Phone } from "lucide-react"
import { callGuest, newIdempotencyKey } from "../lib/api"
import { accentVars } from "../lib/accents"
import { adoptGuestLanguage } from "../lib/dir"
import { localName, setHotelNames, t as translate, useT } from "../lib/i18n"
import { adoptUiLocale } from "../lib/money"
import { clampGuests, maxCapacity } from "../lib/occupancy"
import { petChargeBasis } from "../lib/pets"
import { formatPhoneDisplay, formatPhoneTel } from "../lib/phone"
import { serverError } from "../lib/resource"
import { nightsBetween, stayFromParams, todayPlus } from "../lib/stay"
import { agesToSend, canReserve, sizeAges, StayNotice, type ChildAge } from "../components/ChildAges"
import { setPrivacyTerms } from "../components/PrivacyNotice"
import TrackingConsent from "../components/TrackingConsent"
import { card, Checkout, Confirmation, type Booked, type ChosenRoom, type GuestForm } from "../components/booking/Checkout"
import { GuestPicker } from "../components/booking/GuestPicker"
import {
  ContinueBar, PlainHeader, PromoCode, PromoPopup, SearchHeader, TrustStrip, useCancelTerms, useStayText,
} from "../components/booking/page"
import { Lightbox } from "../components/booking/photos"
import { pill } from "../components/booking/Popup"
import { Capacity, RateBox, RateDetails, RoomDetails, RoomFacts, RoomPhoto, type Room, type StayQuery } from "../components/booking/rates"
import { imagesOf, money, planKey, plansOf, samePlan, type Picked, type Photo, type Plan, type Showcase, type StayResult } from "../components/booking/shared"

interface Resolved {
  kind: "listing" | "site" | "property"
  property: string
  property_slug?: string
  listing_slug?: string
  location_slug?: string
  location_name?: string
}

const textLink =
  "inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-brand-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-600"

/** One large photo and up to four small ones, all opening the viewer. */
function PhotoWall({ photos, name, onOpen }: { photos: Photo[]; name: string; onOpen: (start: number) => void }) {
  const { t } = useT()
  const small = photos.length >= 5 ? photos.slice(1, 5) : []
  const tile = "group relative overflow-hidden bg-zinc-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 "
  return (
    <div className={"grid gap-2 overflow-hidden rounded-2xl " + (small.length ? "md:h-[26rem] md:grid-cols-4 md:grid-rows-2" : "")}>
      {[photos[0], ...small].map((ph, i) => (
        <button key={ph.url} type="button" onClick={() => onOpen(i)} aria-label={t("Open photo {n} of {name}", { n: i + 1, name })}
          className={tile + (i > 0 ? "max-md:hidden" : small.length ? "h-60 md:col-span-2 md:row-span-2 md:h-auto" : "h-60 md:h-[26rem]")}>
          <img src={ph.url} alt="" className="size-full object-cover transition duration-500 group-hover:scale-[1.03]" />
          {i === 0 && photos.length > 1 && (
            <span className="absolute bottom-3 start-3 inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1.5 text-xs font-semibold text-[#fff]">
              <Camera className="size-3.5" aria-hidden />{t("See all {n} photos", { n: photos.length })}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

/** /stay/<slug>: one listing, or one site with its listings. Same search,
 *  rates and confirm step as the hotel's booking page. */
export default function PublicListing() {
  const { t, tn } = useT()
  const { fmtDay, partyLabel } = useStayText()
  useEffect(() => adoptGuestLanguage(), [])
  const { slug, checkin, checkout, adults, children } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const query = params.toString() ? `?${params}` : ""

  const [resolved, setResolved] = useState<Resolved | null>(null)
  const [data, setData] = useState<Showcase | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [search, setSearch] = useState(() => stayFromParams({ checkin, checkout, adults, children }))
  const [ages, setAges] = useState<ChildAge[]>([])
  const [voucher, setVoucher] = useState("")
  const [results, setResults] = useState<Record<string, StayResult>>({})
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState<Picked | null>(null)
  const [form, setForm] = useState<GuestForm>({ first_name: "", last_name: "", phone: "", email: "", special_requests: "", marketing_consent: 0 })
  const [addons, setAddons] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Booked | null>(null)

  const [open, setOpen] = useState<string | null>(null)
  const [promoOpen, setPromoOpen] = useState(false)
  const [rateInfo, setRateInfo] = useState<{ rt: Room; plan: Plan } | null>(null)
  const [roomInfo, setRoomInfo] = useState<Room | null>(null)
  const [lightbox, setLightbox] = useState<{ photos: Photo[]; start: number; title: string } | null>(null)

  const { check_in_date: from, check_out_date: to } = search
  const nights = nightsBetween(from, to)
  const childAges = sizeAges(ages, search.children)
  const agesMissing = search.children > 0 && !agesToSend(childAges)
  const cancelTerms = useCancelTerms(data?.property, from)

  const isSite = resolved?.kind === "site"
  const primary = data?.room_types[0]
  // A listing is capped by its own room type, a site by its roomiest one, so
  // nobody is quoted for a party the booking would then refuse.
  const maxAdults = maxCapacity(data?.room_types, "adults_capacity")
  const maxChildren = maxCapacity(data?.room_types, "children_capacity")
  useEffect(() => {
    // the party also arrives in the URL, past the picker's limits
    setSearch((s) => {
      const a = clampGuests(s.adults, 1, maxAdults)
      const c = clampGuests(s.children, 0, maxChildren)
      return a === s.adults && c === s.children ? s : { ...s, adults: a, children: c }
    })
  }, [maxAdults, maxChildren])

  useEffect(() => {
    if (!slug) return
    let live = true
    setData(null)
    setResolved(null)
    setLoadError(null)
    setSelected(null)
    setResults({})
    void (async () => {
      try {
        const r = await callGuest<Resolved>("kamra.public_api.resolve_slug", { slug })
        if (!live) return
        if (r.kind === "property") {
          // a whole property: its own /book page (sites, listings or rooms),
          // keeping the stay the guest already typed into the URL
          const qs = new URLSearchParams(params)
          qs.set("property", r.property_slug || slug)
          navigate(`/book${checkin ? `/${from}/${to}/${search.adults}/${search.children}` : ""}?${qs}`, { replace: true })
          return
        }
        const d = await callGuest<Showcase & {
          ui_locale?: Parameters<typeof adoptUiLocale>[0] & Parameters<typeof setPrivacyTerms>[0]
          arabic_names?: Record<string, string>
        }>("kamra.public_api.showcase", {
          property: r.property,
          ...(r.listing_slug ? { listing_slug: r.listing_slug } : {}),
          ...(r.location_slug ? { location_slug: r.location_slug } : {}),
        })
        if (!live) return
        adoptUiLocale(d.ui_locale)
        setPrivacyTerms(d.ui_locale)
        setHotelNames(d.arabic_names ?? {})
        setResolved(r)
        setData(d)
      } catch (e) {
        if (live) setLoadError(serverError(e))
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  // the stay lives in the URL, so the link can be shared
  const stayPath = `/${from}/${to}/${search.adults}/${search.children}`
  useEffect(() => {
    if (resolved) navigate(`/stay/${slug}${stayPath}${query}`, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved, stayPath])

  const asked = useRef(0)
  function fetchResults() {
    if (!resolved) return
    const mine = ++asked.current
    setLoading(true)
    callGuest<StayResult[]>("kamra.public_api.search_stay", {
      property: resolved.property,
      check_in_date: from,
      check_out_date: to,
      adults: search.adults,
      children: search.children,
      child_ages: agesToSend(childAges),
      pets: search.pets,
      voucher_code: voucher || undefined,
      listing_slug: resolved.listing_slug,
      location_slug: resolved.location_slug,
    }).then((rows) => {
      if (mine !== asked.current) return
      const map = Object.fromEntries(rows.map((r) => [r.room_type, r]))
      setResults(map)
      setFailed(false)
      // a choice the new search can no longer sell is dropped
      setSelected((s) => (s && canReserve(map[s.room_type]) && plansOf(map[s.room_type]).some((pl) => samePlan(pl, s)) ? s : null))
    }).catch(() => {
      if (mine !== asked.current) return
      setResults({})
      setSelected(null)
      setFailed(true)
    }).finally(() => {
      if (mine === asked.current) setLoading(false)
    })
  }
  useEffect(() => {
    const timer = setTimeout(fetchResults, asked.current ? 300 : 0) // the first one at once
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved, search, ages, voucher])

  const site = useMemo(() => {
    const want = isSite ? resolved?.location_slug : primary?.location_slug
    return data?.locations.find((l) => l.slug === want) ?? data?.locations[0]
  }, [data, isSite, resolved, primary])
  const title = localName((isSite ? resolved?.location_name ?? site?.name : primary?.room_type_name) ?? data?.property.property_name ?? "")
  useEffect(() => {
    if (data) document.title = `${title} · ${localName(data.property.property_name)}`
  }, [data, title])

  // "Confirm booking" is a step in the browser's history, as on the booking
  // page: Back returns to the rates, and it needs a rate to be chosen.
  const roomOf = (name?: string) => data?.room_types.find((r) => r.name === name)
  const chosenRoom = roomOf(selected?.room_type)
  const chosenPlan = selected ? plansOf(results[selected.room_type]).find((pl) => samePlan(pl, selected)) : undefined
  const wantsConfirm = (location.state as { step?: string } | null)?.step === "confirm"
  const confirming = wantsConfirm && !!chosenRoom && !!chosenPlan
  const here = location.pathname + location.search
  useEffect(() => {
    if (wantsConfirm && !confirming && data && !loading) navigate(here, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsConfirm, confirming, data, loading])
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [confirming, done])
  useEffect(() => {
    if (wantsConfirm || !done) return
    setDone(null)
    setSelected(null)
    fetchResults()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsConfirm, done])

  // one key per booking attempt: a retry of the same request replays it
  const attempt = useRef<{ body: string; key: string } | null>(null)
  async function submit() {
    if (!resolved || !selected) return
    setBusy(true)
    setError(null)
    const body = {
      property: resolved.property,
      room_type: selected.room_type,
      meal_plan: selected.meal_plan,
      rate_plan: selected.rate_plan || undefined,
      check_in_date: from,
      check_out_date: to,
      adults: search.adults,
      children: search.children,
      child_ages: agesToSend(childAges),
      pets: search.pets,
      guest_name: `${form.first_name.trim()} ${form.last_name.trim()}`,
      phone: form.phone,
      email: form.email,
      special_requests: form.special_requests,
      marketing_consent: form.marketing_consent,
      voucher_code: voucher,
      source_tag: params.get("src") || params.get("utm_source") || undefined,
      addons: Object.entries(addons).filter(([, qty]) => qty > 0).map(([experience, qty]) => ({ experience, qty })),
    }
    const text = JSON.stringify(body)
    if (attempt.current?.body !== text) attempt.current = { body: text, key: newIdempotencyKey() }
    try {
      const res = await callGuest<Omit<Booked, "amount"> & { amount_after_tax: number }>(
        "kamra.public_api.book", { ...body, idempotency_key: attempt.current.key })
      attempt.current = null
      setDone({
        ...res,
        amount: res.amount_after_tax,
        advance_due: Number(res.advance_due || 0),
        balance_at_hotel: Number(res.balance_at_hotel ?? res.amount_after_tax),
      })
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  if (loadError)
    return (
      <div className="booking-page flex min-h-screen items-center justify-center bg-zinc-100 px-4">
        <div className={card + " max-w-md p-8 text-center"}>
          <CalendarDays className="mx-auto size-10 text-zinc-400" aria-hidden />
          <h1 className="mt-4 text-xl font-semibold text-zinc-900">{t("We couldn't find that property")}</h1>
          <p className="mt-2 text-sm text-zinc-600">{translate(loadError)}</p>
          <Link to="/book" className={pill.solid + " mt-6"}>{t("See all properties")}</Link>
        </div>
      </div>
    )
  if (!data || !resolved)
    return (
      <div className="booking-page min-h-screen bg-zinc-100" aria-busy="true" aria-label={t("Loading…")}>
        <div className="h-[84px] bg-white shadow-sm" />
        <div className="mx-auto max-w-[1340px] animate-pulse space-y-4 px-4 py-6 md:px-5">
          <div className="h-60 rounded-2xl bg-zinc-200 md:h-[26rem]" />
          <div className="h-56 rounded-2xl bg-white" />
        </div>
      </div>
    )

  const p = data.property
  const isStr = p.property_kind === "Short Term Rental"
  const minNights = p.minimum_nights || 1
  const nightsLabel = tn(nights, "{n} night", "{n} nights")
  const mealPlanOf = (mp: string) => data.meal_plans.find((m) => m.name === mp)
  const mealLabel = (mp: string) => (mp ? translate(mealPlanOf(mp)?.label ?? mp) : t("Room only"))
  const rateName = (plan: Plan) => (plan.rate_plan ? localName(plan.rate_plan_name || plan.rate_plan) : mealLabel(plan.meal_plan))
  const cta = p.booking_mode === "Request to Book" ? t("Request to book")
    : p.payment_mode === "Full online" ? t("Confirm & pay")
      : isStr ? t("Book this listing") : t("Confirm booking")

  const address = site?.address ?? primary?.location_address
  const mapsUrl = site?.google_maps_url ?? primary?.google_maps_url
  const lat = site?.latitude ?? primary?.latitude
  const lng = site?.longitude ?? primary?.longitude
  const phone = site?.phone ?? p.phone
  const own = isSite
    ? [...(site?.cover_image ? [{ url: site.cover_image, caption: null }] : []), ...data.room_types.flatMap((rt) => imagesOf(rt.media))]
    : imagesOf(primary?.media ?? [])
  const photos: Photo[] = [...own, ...(p.gallery ?? []), ...(p.hero_image ? [{ url: p.hero_image, caption: null }] : [])]
    .filter((ph, i, all) => ph.url && all.findIndex((x) => x.url === ph.url) === i)

  const hotelQuery = new URLSearchParams(params)
  if (p.property_slug) hotelQuery.set("property", p.property_slug)
  const back = !isSite && primary?.location_slug
    ? `/stay/${primary.location_slug}${stayPath}${query}`
    : `/book${stayPath}?${hotelQuery}`

  const setDates = (check_in_date: string, check_out_date: string) => {
    setSearch((s) => ({ ...s, check_in_date, check_out_date }))
    setOpen(null)
  }
  const askFor = (panel: string) => {
    window.scrollTo({ top: 0, behavior: "smooth" })
    setOpen(panel)
  }
  const promo = (look: "pill" | "field") => (
    <PromoCode property={p.name} nights={nights} applied={voucher} onApplied={setVoucher} look={look} />
  )
  const stay: StayQuery = {
    property: p.name, check_in_date: from, check_out_date: to, adults: search.adults, children: search.children,
    child_ages: agesToSend(childAges), pets: search.pets, voucher_code: voucher || undefined,
  }

  const allPlans = data.room_types.filter((rt) => canReserve(results[rt.name])).flatMap((rt) => plansOf(results[rt.name]))
  const lowest = Math.min(...allPlans.map((pl) => pl.amount_after_tax))
  const waiting = loading && Object.keys(results).length === 0

  const rates = (rt: Room) => {
    const r = results[rt.name]
    if (waiting)
      return <div className="animate-pulse space-y-3" aria-hidden><div className="h-36 rounded-2xl bg-zinc-100" /><div className="h-36 rounded-2xl bg-zinc-100" /></div>
    if (!r || !canReserve(r))
      return (
        <div className="rounded-2xl border border-dashed border-zinc-300 px-5 py-8 text-center">
          <p className="font-semibold text-zinc-900">
            {failed ? t("We couldn't load prices for these dates. Try different dates, or contact the property.")
              : r && r.rooms_left > 0 ? t("Not available for this search") : t("Sold out for these dates")}
          </p>
          <StayNotice row={r} />
          <button type="button" className={pill.outline + " mt-4"} onClick={() => askFor("dates")}>{t("Try other dates")}</button>
        </div>
      )
    return (
      <div className={"space-y-3 transition-opacity " + (loading ? "pointer-events-none opacity-50" : "")}>
        {r.rooms_left > 0 && r.rooms_left <= 3 && !(isStr && r.rooms_left === 1) && (
          <p className="text-sm font-semibold text-rose-700">{tn(r.rooms_left, "Only {n} room left for these dates", "Only {n} rooms left for these dates")}</p>
        )}
        <StayNotice row={r} />
        <ul className="space-y-3">
          {[...plansOf(r)].sort((a, b) => a.amount_after_tax - b.amount_after_tax).map((plan) => {
            const on = selected?.room_type === rt.name && samePlan(selected, plan)
            return (
              <RateBox key={planKey(plan)} rt={rt} plan={plan} mealPlan={mealPlanOf(plan.meal_plan)} hasMeals={data.meal_plans.length > 0}
                mealName={rateName(plan)} guests={partyLabel(search)} nights={nights} terms={cancelTerms(r, plan)} on={on}
                best={allPlans.length > 1 && plan.amount_after_tax === lowest} disabled={agesMissing} stay={stay}
                onSelect={() => setSelected(on ? null : { room_type: rt.name, meal_plan: plan.meal_plan, rate_plan: plan.rate_plan })}
                onDetails={() => setRateInfo({ rt, plan })} onPickDates={setDates} />
            )
          })}
        </ul>
      </div>
    )
  }

  const chosen: ChosenRoom[] = chosenRoom && chosenPlan
    ? [{
        key: "0", rt: chosenRoom, title: localName(chosenRoom.room_type_name), meal: rateName(chosenPlan),
        guests: partyLabel(search), plan: chosenPlan, terms: cancelTerms(results[chosenRoom.name], chosenPlan),
      }]
    : []
  const due = chosenPlan?.advance_due || 0
  const showBar = !confirming && chosen.length > 0

  const about = isSite ? p.description : primary?.description
  const amenities = (isSite ? p.amenities : primary?.amenities) ?? []
  const rules = ([
    [t("House rules"), p.house_rules], [t("Pets Policy"), p.pets_policy],
    [t("Children & Extra Beds"), p.children_policy], [t("Extra Bed Policy"), p.extra_bed_policy],
  ] as const).filter(([, v]) => v)
  const facts: [string, string][] = [
    [t("Check-in"), t("From {time}", { time: p.checkin_time?.slice(0, 5) })],
    [t("Check-out"), t("By {time}", { time: p.checkout_time?.slice(0, 5) })],
    ...(minNights > 1 ? [[t("Minimum stay"), tn(minNights, "{n} night", "{n} nights")] as [string, string]] : []),
    ...((p.cleaning_fee || 0) > 0 ? [[t("Cleaning fee"), t("{amount} (one-time)", { amount: money(p.cleaning_fee) })] as [string, string]] : []),
    ...((p.security_deposit_amount || 0) > 0 ? [[t("Security deposit"), t("{amount} (refundable)", { amount: money(p.security_deposit_amount) })] as [string, string]] : []),
    ...(p.pets_allowed && (p.pet_charge || 0) > 0 ? [[t("Pet charge"), `${money(p.pet_charge || 0)} ${petChargeBasis(p.pet_charge_basis, t)}`] as [string, string]] : []),
  ]
  const h2 = "text-xl font-semibold text-zinc-900"

  const listing = (
    <>
      <Link to={back} className={textLink + " mb-2"}>
        <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />{isSite ? t("All properties") : t("Back to property")}
      </Link>
      {photos.length > 0 && <PhotoWall photos={photos} name={title} onOpen={(start) => setLightbox({ photos, start, title })} />}
      <div className={"grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem] " + (photos.length ? "mt-4" : "")}>
        <div className="space-y-4">
          <section className={card + " p-4 md:p-5"}>
            <h1 className="text-2xl font-semibold leading-tight text-zinc-900 rtl:leading-snug md:text-3xl">{title}</h1>
            {address && <p className="mt-1.5 flex items-start gap-1.5 text-sm text-zinc-600"><MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />{address}</p>}
            <div className="mt-2">
              {!isSite && primary
                ? <Capacity rt={primary} />
                : <p className="text-sm text-zinc-600">{t("From {amount} per night", { amount: money(Math.min(...data.room_types.map((r) => r.base_price))) })} · {tn(data.room_types.length, "{n} listing", "{n} listings")}</p>}
            </div>
          </section>

          <div id="stay-results" className="scroll-mt-4 space-y-4 xl:scroll-mt-[100px]" aria-busy={loading}>
            {agesMissing && (
              <button type="button" onClick={() => askFor("guests")}
                className="w-full rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-start text-sm font-medium text-amber-800">{t("Choose each child's age; this determines the price.")}</button>
            )}
            {!isSite && primary && (
              <section className={card + " p-4 md:p-5"}>
                <h2 className={h2 + " mb-3"}>{t("Rates for your dates")}</h2>
                {rates(primary)}
              </section>
            )}
            {isSite && <h2 className={h2}>{t("Choose a listing")}</h2>}
            {isSite && data.room_types.map((rt) => (
              <article key={rt.name} className={card + " p-4 md:p-5"}>
                <div className="mb-4 flex flex-col gap-4 sm:flex-row">
                  <div className="sm:w-60 sm:shrink-0">
                    <RoomPhoto rt={rt} className="h-44 sm:h-36" onOpen={(ph) => setLightbox({ photos: ph, start: 0, title: localName(rt.room_type_name) })} />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <h3 className="text-xl font-semibold text-zinc-900">{localName(rt.room_type_name)}</h3>
                    <Capacity rt={rt} />
                    {rt.description && <p className="line-clamp-2 text-sm text-zinc-600">{rt.description}</p>}
                    {rt.listing_slug
                      ? <Link to={`/stay/${rt.listing_slug}${stayPath}${query}`} className={textLink}>{t("View details")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden /></Link>
                      : <button type="button" className={textLink} onClick={() => setRoomInfo(rt)}>{t("View room details")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden /></button>}
                  </div>
                </div>
                {rates(rt)}
              </article>
            ))}
          </div>
        </div>

        <aside className="space-y-4">
          {(about || amenities.length > 0 || p.permit_id || !isSite) && (
            <section className={card + " space-y-4 p-4 md:p-5"}>
              <h2 className={h2}>{isSite ? t("About the property") : t("Room details")}</h2>
              {!isSite && primary && <RoomFacts rt={primary} />}
              {about && <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-700">{about}</p>}
              {amenities.length > 0 && (
                <div>
                  <h3 className="mb-2 font-semibold text-zinc-900">{t("Amenities")}</h3>
                  <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm text-zinc-700">
                    {amenities.map((a) => <li key={a} className="flex items-center gap-1.5"><Check className="size-4 shrink-0 text-brand-600" aria-hidden />{translate(a)}</li>)}
                  </ul>
                </div>
              )}
              {p.permit_id && <p className="text-xs text-zinc-500">{t("Permit / registration ID")}: {p.permit_id}</p>}
            </section>
          )}
          <section className={card + " p-4 md:p-5"}>
            <h2 className={h2}>{isStr ? t("Stay policies") : t("Hotel Policies & Rules")}</h2>
            <dl className="mt-1 divide-y divide-zinc-200 text-sm">
              {facts.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-6 py-3"><dt className="text-zinc-600">{label}</dt><dd className="text-end font-medium text-zinc-900">{value}</dd></div>
              ))}
              {rules.map(([label, value]) => (
                <div key={label} className="py-3"><dt className="font-medium text-zinc-900">{label}</dt><dd className="mt-1 whitespace-pre-line text-zinc-600">{value}</dd></div>
              ))}
            </dl>
          </section>
          {(address || mapsUrl || (!!lat && !!lng)) && (
            <section className={card + " space-y-3 p-4 md:p-5"}>
              <h2 className={h2}>{t("Where you’ll be")}</h2>
              {!!lat && !!lng && (
                <iframe title={t("Map")} loading="lazy" referrerPolicy="no-referrer-when-downgrade" className="h-52 w-full rounded-xl border border-zinc-200"
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.02}%2C${lat - 0.02}%2C${lng + 0.02}%2C${lat + 0.02}&layer=mapnik&marker=${lat}%2C${lng}`} />
              )}
              {address && <p className="flex items-start gap-2 text-sm text-zinc-800"><MapPin className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />{address}</p>}
              {mapsUrl && <a href={mapsUrl} target="_blank" rel="noreferrer" className={textLink}>{t("Open in Google Maps")}<ExternalLink className="size-3.5" aria-hidden /></a>}
            </section>
          )}
          {phone && (
            <section className={card + " p-4 md:p-5"}>
              <h2 className={h2}>{isStr ? t("Host & caretaker") : t("Contact")}</h2>
              <p className="mt-1 text-sm text-zinc-600">{t("Call for directions, check-in help, or on-site questions.")}</p>
              <a href={`tel:${formatPhoneTel(phone, p.country)}`} className={pill.outline + " mt-3 w-full"}>
                <Phone className="size-4" aria-hidden /><bdi dir="ltr">{formatPhoneDisplay(phone, p.country)}</bdi>
              </a>
            </section>
          )}
        </aside>
      </div>
    </>
  )

  return (
    <div className="booking-page min-h-screen bg-zinc-100 text-zinc-900" style={accentVars(p.brand_accent)}>
      {confirming ? <PlainHeader name={p.property_name} logo={p.logo_url} /> : (
        <>
          <SearchHeader property={p} note={isSite || !site?.slug ? null : <p className="truncate text-sm text-zinc-600">{localName(site.name)}</p>}
            from={from} to={to} minNights={minNights} open={open} setOpen={setOpen} onDates={setDates} onSearch={fetchResults} blocked={agesMissing}
            guestsTitle={t("Guests")} guestsLabel={partyLabel(search)}
            guests={
              <GuestPicker parties={[{ adults: search.adults, children: search.children, child_ages: childAges }]} roomsNeeded={1}
                maxAdults={maxAdults || undefined} maxChildren={maxChildren || undefined}
                onParty={(_, a, c) => setSearch((s) => ({ ...s, adults: a, children: c }))} onAges={(_, next) => setAges(next)}
                pets={p.pets_allowed ? {
                  value: search.pets, onChange: (pets) => setSearch((s) => ({ ...s, pets })),
                  note: (p.pet_charge || 0) > 0 ? `${money(p.pet_charge || 0)} ${petChargeBasis(p.pet_charge_basis, t)}` : "",
                } : undefined} />
            }
            promo={promo("pill")} onPromo={{ open: () => setPromoOpen(true), active: !!voucher }} />
          <TrustStrip property={p} />
        </>
      )}

      <main className={"mx-auto max-w-[1340px] px-4 py-4 md:px-5 " + (showBar ? "pb-32" : "pb-10")}>
        {confirming && done ? (
          <Confirmation done={done} rooms={chosen} dates={`${fmtDay(from)} ${t("to")} ${fmtDay(to)}`} isStr={isStr} onDone={() => navigate(here, { replace: true })} />
        ) : confirming ? (
          <Checkout data={data} rooms={chosen} from={fmtDay(from)} to={fmtDay(to)} nights={nightsLabel} promo={promo("field")}
            form={form} setForm={setForm} addons={addons} setAddons={setAddons} error={error} busy={busy} waiting={loading} cta={cta} due={due}
            onBack={() => navigate(-1)} onSubmit={submit} />
        ) : listing}
      </main>

      {showBar && chosenRoom && chosenPlan && (
        <ContinueBar total={money(chosenPlan.amount_after_tax)} disabled={loading || agesMissing}
          note={due > 0 ? t("{amount} due now", { amount: money(due) }) : t("Taxes and fees included")}
          onOpen={() => setRateInfo({ rt: chosenRoom, plan: chosenPlan })}
          onContinue={() => { setError(null); navigate(here, { state: { step: "confirm" } }) }} />
      )}
      {promoOpen && <PromoPopup onClose={() => setPromoOpen(false)}>{promo("field")}</PromoPopup>}
      {roomInfo && (
        <RoomDetails rt={roomInfo} onClose={() => setRoomInfo(null)}
          onPhotos={(ph, start) => setLightbox({ photos: ph, start, title: localName(roomInfo.room_type_name) })} />
      )}
      {rateInfo && (() => {
        const terms = cancelTerms(results[rateInfo.rt.name], rateInfo.plan)
        return (
          <RateDetails rt={rateInfo.rt} plan={rateInfo.plan} result={results[rateInfo.rt.name]} mealPlan={mealPlanOf(rateInfo.plan.meal_plan)}
            hasMeals={data.meal_plans.length > 0} mealName={rateName(rateInfo.plan)} nights={nights} pets={search.pets} terms={terms}
            bookedDay={fmtDay(todayPlus(0))} arrivalDay={fmtDay(from)} untilDay={terms?.until ? fmtDay(terms.until) : null}
            onClose={() => setRateInfo(null)} />
        )
      })()}
      {lightbox && <Lightbox photos={lightbox.photos} start={lightbox.start} title={lightbox.title} onClose={() => setLightbox(null)} />}
      <TrackingConsent key={resolved.property} property={resolved.property} ga4={p.ga4_measurement_id} pixel={p.meta_pixel_id} />
    </div>
  )
}
