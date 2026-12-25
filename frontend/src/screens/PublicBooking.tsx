import { useEffect, useRef, useState } from "react"
import { singleRoomMaxCapacity } from "../lib/occupancy"
import { CountInput } from "../components/CountInput"
import { setPrivacyTerms } from "../components/PrivacyNotice"
import TrackingConsent from "../components/TrackingConsent"
import { trackEvent } from "../lib/tracking"
import { Link, useLocation, useNavigate, useParams } from "react-router-dom"
import {
  AlertCircle,
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUpNarrowWide,
  BedDouble,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  MapPin,
  Search,
  ShieldCheck,
  Star,
  Tag,
  Users,
  Utensils,
  Wallet,
  X,
  Zap,
} from "lucide-react"
import { callGuest, getDefaultProperty, newIdempotencyKey } from "../lib/api"
import { serverError } from "../lib/resource"
import { accentVars } from "../lib/accents"
import { Button } from "../components/ui/button"
import PinMap, { type Pin } from "../components/PinMap"
import { locale, adoptUiLocale, fmtAmount } from "../lib/money"
import { formatPhoneDisplay, formatPhoneTel } from "../lib/phone"
import { petChargeBasis } from "../lib/pets"
import { useT, t as translate, localName, setHotelNames } from "../lib/i18n"
import { adoptGuestLanguage } from "../lib/dir"
import { LanguageSwitcher } from "../components/LanguageSwitcher"
import { addDays, nightsBetween, parseDate, stayFromParams, todayPlus } from "../lib/stay"
import { agesToSend, canReserve, sizeAges, StayNotice, type ChildAge } from "../components/ChildAges"
import AboutHotel from "../components/booking/AboutHotel"
import { Checkout, Confirmation, type Booked, type ChosenRoom, type GuestForm } from "../components/booking/Checkout"
import { GuestPicker, type RoomParty } from "../components/booking/GuestPicker"
import { Lightbox } from "../components/booking/photos"
import { Dropdown, pill, Popup } from "../components/booking/Popup"
import {
  CancelLine, Capacity, MealsLine, Price, PriceLines, RateBox, RateDetails, RoomDetails, RoomPhoto, SelectButton,
  type Room, type StayQuery, type Terms,
} from "../components/booking/rates"
import { StayCalendar } from "../components/booking/StayPicker"
import { imagesOf, money, plansOf, type Photo, type Plan, type Showcase, type StayResult } from "../components/booking/shared"

const inputCls =
  "w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-base " +
  "focus:outline-2 focus:outline-offset-1 focus:outline-brand-600"

const initials = (name: string) =>
  name.split(" ").map((w) => w[0]).slice(0, 2).join("")

/** "Jeddah, Jeddah": city and region are often the same, and the hotel's
 *  name may already say where it is. Name each place once, translated. */
function placeLine(_name: string, ...parts: (string | null | undefined)[]): string {
  const seen: string[] = []
  for (const raw of parts) {
    const x = (raw || "").trim()
    if (!x) continue
    const low = x.toLowerCase()
    if (seen.some((s) => s.toLowerCase() === low)) continue
    seen.push(x)
  }
  return seen.map((x) => translate(x)).join(", ")
}

function setMetaTag(name: string, content: string) {
  let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (!el) {
    el = document.createElement("meta")
    el.name = name
    document.head.appendChild(el)
  }
  el.content = content
}

interface PropertyCard {
  name: string
  property_name: string
  property_slug: string
  city: string | null
  state: string | null
  hero_image: string | null
  logo_url: string | null
  property_kind: string | null
  description: string | null
  from_rate: number
}

/** One room type that can take the stay, from search_properties. */
interface PlaceResult {
  property: string
  property_name: string
  property_slug: string
  city: string | null
  room_type: string
  room_type_name: string
  location_name: string | null
  image: string | null
  latitude: number | null
  longitude: number | null
  distance_km: number | null
  amount_after_tax: number
  nights: number
  rooms_left: number
  needs_confirmation: boolean
  currency_symbol: string
}

type Stay = ReturnType<typeof stayFromParams>

/** /book on a site with several properties: search them all by place, dates
 *  and guests (#868), or pick one, then book it. Each card opens that
 *  property's own page with the stay already filled in. */
function PropertyChooser({
  properties,
  radii,
  search,
  setSearch,
  stayPath,
  query,
}: {
  properties: PropertyCard[]
  radii: number[]
  search: Stay
  setSearch: (fn: (s: Stay) => Stay) => void
  stayPath: string
  query: string
}) {
  const { t, tn } = useT()
  useEffect(() => {
    document.title = t("Places to stay - book direct")
  }, [t])
  const linkFor = (slug: string, room?: string) => {
    const qs = new URLSearchParams(query)
    qs.set("property", slug)
    if (room) qs.set("room", room)
    return `/book${stayPath}?${qs}`
  }
  const [place, setPlace] = useState("")
  const [radius, setRadius] = useState(0)
  const [found, setFound] = useState<{
    center: { latitude: number; longitude: number } | null
    results: PlaceResult[]
    more: boolean
  } | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)

  function runSearch(e: React.FormEvent) {
    e.preventDefault()
    setSearching(true)
    setSearchError(null)
    callGuest<NonNullable<typeof found>>("kamra.public_api.search_properties", {
      place,
      check_in_date: search.check_in_date,
      check_out_date: search.check_out_date,
      adults: search.adults,
      children: search.children,
      radius_km: radius || undefined,
    })
      .then(setFound)
      .catch((err) => {
        setFound(null)
        setSearchError(serverError(err) || t("Search failed. Please try again."))
      })
      .finally(() => setSearching(false))
  }

  // one numbered pin per property, in the order the results show them
  const pinNo: Record<string, number> = {}
  const pins: Pin[] = []
  for (const r of found?.results ?? []) {
    if (r.property in pinNo || r.latitude == null || r.longitude == null) continue
    pinNo[r.property] = pins.length + 1
    pins.push({ lat: r.latitude, lon: r.longitude, label: String(pins.length + 1), title: r.property_name })
  }
  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 sm:text-4xl">
              {t("Places to stay")}
            </h1>
            <p className="mt-2 text-zinc-500">
              {t("Pick a property to see its rooms, prices and availability.")}
            </p>
          </div>
          <LanguageSwitcher />
        </div>
        <form
          onSubmit={runSearch}
          className="mt-8 grid grid-cols-2 gap-3 rounded-2xl border border-zinc-200 bg-white p-4 md:grid-cols-6"
        >
          <label className="col-span-2 block">
            <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Where")}</span>
            <input
              type="search"
              className={inputCls}
              value={place}
              maxLength={100}
              placeholder={t("Town, area or property")}
              onChange={(e) => setPlace(e.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Check-in")}</span>
            <input
              type="date"
              className={inputCls}
              value={search.check_in_date}
              min={todayPlus(0)}
              onChange={(e) => {
                const check_in_date = e.target.value
                if (!parseDate(check_in_date)) return
                const next = addDays(check_in_date, 1)
                setSearch((s) => ({
                  ...s,
                  check_in_date,
                  check_out_date: s.check_out_date > check_in_date ? s.check_out_date : next,
                }))
              }}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Check-out")}</span>
            <input
              type="date"
              className={inputCls}
              value={search.check_out_date}
              min={addDays(search.check_in_date, 1)}
              onChange={(e) => {
                const check_out_date = e.target.value
                if (parseDate(check_out_date) && check_out_date > search.check_in_date)
                  setSearch((s) => ({ ...s, check_out_date }))
              }}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Adults")}</span>
            <CountInput
              min={1}
              max={30}
              inputClassName={inputCls}
              value={search.adults}
              onChange={(n) => setSearch((s) => ({ ...s, adults: n }))}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Children")}</span>
            <CountInput
              min={0}
              max={20}
              inputClassName={inputCls}
              value={search.children}
              onChange={(n) => setSearch((s) => ({ ...s, children: n }))}
            />
          </label>
          {radii.length > 0 && (
            <label className="col-span-2 block md:col-span-2">
              <span className="mb-1 block text-xs font-medium text-zinc-500">{t("Distance")}</span>
              <select className={inputCls} value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
                <option value={0}>{t("Only this place")}</option>
                {radii.map((km) => (
                  <option key={km} value={km}>{t("Within {n} km", { n: km })}</option>
                ))}
              </select>
            </label>
          )}
          <div className={`col-span-2 flex items-end ${radii.length ? "md:col-span-4" : "md:col-span-6"}`}>
            <Button type="submit" disabled={searching} className="w-full md:w-auto">
              <Search className="size-4" aria-hidden />
              {searching ? t("Searching…") : t("Search")}
            </Button>
          </div>
        </form>

        {searchError && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{searchError}</p>
        )}

        {found && (
          <section className="mt-8" aria-live="polite">
            <h2 className="text-lg font-semibold text-zinc-900">
              {found.results.length
                ? tn(found.results.length, "{n} stay found", "{n} stays found")
                : t("Nothing free for these dates and guests. Try other dates or a wider distance.")}
            </h2>
            {pins.length > 0 && (
              <div className="mt-4">
                <PinMap
                  pins={pins}
                  center={found.center ? { lat: found.center.latitude, lon: found.center.longitude } : null}
                />
              </div>
            )}
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {found.results.map((r) => (
                <li key={`${r.property}/${r.room_type}`}>
                  <Link
                    to={linkFor(r.property_slug, r.room_type)}
                    className="group flex h-full gap-3 overflow-hidden rounded-2xl border border-zinc-200 bg-white p-3 transition hover:border-zinc-300 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                  >
                    <div className="relative size-24 shrink-0 overflow-hidden rounded-xl bg-zinc-100">
                      {r.image && <img src={r.image} alt="" loading="lazy" className="size-full object-cover" />}
                      {pinNo[r.property] && (
                        <span className="absolute start-1 top-1 flex size-6 items-center justify-center rounded-full bg-brand-700 text-xs font-semibold text-white">
                          {pinNo[r.property]}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-zinc-900">{r.room_type_name}</p>
                      <p className="truncate text-sm text-zinc-600">
                        {[r.property_name, r.location_name || r.city].filter(Boolean).join(" · ")}
                      </p>
                      {r.distance_km != null && (
                        <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-zinc-500">
                          <MapPin className="size-3" aria-hidden />
                          {t("{n} km away", { n: r.distance_km })}
                        </p>
                      )}
                      <p className="mt-1 text-sm text-zinc-500">
                        <span className="text-base font-semibold text-zinc-900">
                          {r.currency_symbol}{fmtAmount(r.amount_after_tax)}
                        </span>{" "}
                        {tn(r.nights, "for {n} night, all in", "for {n} nights, all in")}
                      </p>
                      {r.needs_confirmation && (
                        <p className="text-xs text-amber-700">{t("The property confirms this party size")}</p>
                      )}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            {found.more && (
              <p className="mt-3 text-sm text-zinc-500">{t("More places match. Type a more exact place to see them.")}</p>
            )}
          </section>
        )}

        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {properties.map((p) => (
            <Link
              key={p.name}
              to={linkFor(p.property_slug)}
              className="group overflow-hidden rounded-2xl border border-zinc-200 bg-white transition hover:border-zinc-300 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            >
              <div className="relative aspect-[4/3] overflow-hidden bg-zinc-100">
                {p.hero_image ? (
                  <img
                    src={p.hero_image}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover transition duration-500 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex size-full items-center justify-center bg-brand-900 text-white">
                    <span className="text-4xl font-semibold tracking-tight">{initials(p.property_name)}</span>
                  </div>
                )}
                {p.property_kind && (
                  <span className="absolute start-3 top-3 rounded-full bg-white/95 px-2.5 py-1 text-xs font-medium text-zinc-700 shadow-sm">
                    {p.property_kind === "Short Term Rental" ? t("Villa / home") : translate(p.property_kind)}
                  </span>
                )}
              </div>
              <div className="p-5">
                <h2 className="text-lg font-semibold text-zinc-900">{localName(p.property_name)}</h2>
                {(p.city || p.state) && (
                  <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-zinc-500">
                    <MapPin className="size-3.5 shrink-0" aria-hidden />
                    {placeLine(p.property_name, p.city, p.state)}
                  </p>
                )}
                {p.description && (
                  <p className="mt-2 line-clamp-2 text-sm text-zinc-600">{p.description}</p>
                )}
                <div className="mt-4 flex items-end justify-between gap-2 border-t border-zinc-100 pt-4">
                  <p className="text-sm text-zinc-500">
                    {p.from_rate > 0 ? (
                      <>
                        {t("from")}{" "}
                        <span className="text-lg font-semibold text-zinc-900">{money(p.from_rate)}</span>
                        {" "}/ {t("night")}
                      </>
                    ) : (
                      t("See rooms and prices")
                    )}
                  </p>
                  <span className="inline-flex items-center gap-1 text-sm font-medium text-brand-700">
                    {t("View rooms")}
                    <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  )
}

function distributeGuests(adults: number, children: number, rooms: number): RoomParty[] {
  const r = Math.max(1, rooms)
  const baseA = Math.floor(adults / r)
  let remA = adults % r
  const baseC = Math.floor(children / r)
  let remC = children % r
  const list: RoomParty[] = []
  for (let i = 0; i < r; i++) {
    const a = baseA + (remA > 0 ? 1 : 0)
    if (remA > 0) remA--
    const c = baseC + (remC > 0 ? 1 : 0)
    if (remC > 0) remC--
    list.push({ adults: a, children: c, child_ages: Array(c).fill("") })
  }
  return list
}

/** Prefer structured `room_index` (0-based) from the server; fall back to text. */
function matchesRoomError(
  errorMsg: string | null | undefined,
  roomIdx: number,
  roomTypeName?: string,
  roomTypeDoc?: string,
  errorRoomIndex?: number | null,
): boolean {
  if (errorRoomIndex != null) return errorRoomIndex === roomIdx
  if (!errorMsg) return false
  const lower = errorMsg.toLowerCase()
  const roomNum = roomIdx + 1
  if (lower.includes(`room ${roomNum}`) || lower.includes(`room #${roomNum}`) || lower.includes(`quarto ${roomNum}`) || lower.includes(`habitación ${roomNum}`)) {
    return true
  }
  if (roomTypeName && lower.includes(roomTypeName.toLowerCase())) {
    return true
  }
  if (roomTypeDoc && lower.includes(roomTypeDoc.toLowerCase())) {
    return true
  }
  return false
}

/** Read `room_index` from a Frappe `_server_messages` payload, if present. */
function roomIndexFromError(e: unknown): number | null {
  try {
    const body = (e as { body?: string }).body
    if (!body) return null
    const parsed = JSON.parse(body) as { _server_messages?: string }
    const msgs = JSON.parse(parsed._server_messages ?? "[]") as unknown[]
    for (const raw of msgs) {
      const m = typeof raw === "string" ? JSON.parse(raw) : raw
      if (m && typeof (m as { room_index?: unknown }).room_index === "number") {
        return (m as { room_index: number }).room_index
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

export default function PublicBooking() {
  const { t, tn, lang } = useT()
  useEffect(() => adoptGuestLanguage(), [])
  const params = useParams()
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  const location = useLocation()
  const [property, setProperty] = useState<string | null>(null)
  const [catalogMode, setCatalogMode] = useState<string | null>(null)
  const [sites, setSites] = useState<
    {
      name: string
      slug: string | null
      address: string | null
      from_rate: number
      room_types: string[]
      listing_count?: number
      cover_image?: string | null
      google_maps_url?: string | null
      phone?: string | null
      city?: string | null
      state?: string | null
      latitude?: number | null
      longitude?: number | null
    }[]
  >([])
  const [data, setData] = useState<Showcase | null>(null)
  // several properties live on one site: the guest picks one first
  const [properties, setProperties] = useState<PropertyCard[]>([])
  const [radii, setRadii] = useState<number[]>([])
  // A property slug where the check-in date goes (/book/kamra-demo-palace,
  // a hand-typed or older link) means that property, not a date.
  const slugInPath = params.checkin && !parseDate(params.checkin) ? params.checkin : null
  const searchParams = new URLSearchParams(location.search)
  const propertySlug = searchParams.get("property") || slugInPath

  const [search, setSearch] = useState(() => {
    const raw = slugInPath ? {} : params
    return stayFromParams({
      checkin: raw.checkin || searchParams.get("check_in_date") || searchParams.get("checkin") || undefined,
      checkout: raw.checkout || searchParams.get("check_out_date") || searchParams.get("checkout") || undefined,
      adults: raw.adults || searchParams.get("adults") || undefined,
      children: raw.children || searchParams.get("children") || undefined,
      rooms: raw.rooms || searchParams.get("rooms") || undefined,
    })
  })

  const singleMaxCapacity = singleRoomMaxCapacity(data?.room_types)
  const minRoomsNeeded = singleMaxCapacity > 0
    ? Math.max(1, Math.ceil((search.adults + search.children) / singleMaxCapacity))
    : 1

  const [sameRoomError, setSameRoomError] = useState<string | null>(null)

  const [activeRoomIndex, setActiveRoomIndex] = useState(0)
  const [selectedRooms, setSelectedRooms] = useState<Record<number, {
    room_type: string
    room_type_name: string
    meal_plan: string
    amount: number
    advance_due: number
    plan: Plan
  }>>({})
  const [multiRoomResults, setMultiRoomResults] = useState<{
    multi_room: boolean
    rooms: StayResult[][]
    inventory: Record<string, number>
  } | null>(null)


  const curRooms = search.rooms || 1
  const [childAgesState, setChildAges] = useState<ChildAge[]>([])
  const childAges = sizeAges(childAgesState, search.children)
  const [customParties, setCustomParties] = useState<RoomParty[] | null>(null)

  const roomParties: RoomParty[] = (customParties && customParties.length === curRooms)
    ? customParties
    : distributeGuests(search.adults, search.children, curRooms)
  // one room keeps its ages in childAges; copy them so adding a room keeps them
  if (curRooms === 1)
    roomParties[0] = { ...roomParties[0], adults: search.adults, children: search.children, child_ages: childAges }

  function updateRoomParty(roomIdx: number, newAdults: number, newChildren: number) {
    const nextAdults = Math.max(0, Math.min(10, newAdults))
    const nextChildren = Math.max(0, Math.min(10, newChildren))
    const updated = roomParties.map((p, i) => {
      if (i !== roomIdx) return { ...p }
      const resizedAges = sizeAges(p.child_ages || [], nextChildren)
      return { adults: nextAdults, children: nextChildren, child_ages: resizedAges }
    })
    setCustomParties(updated)
    const totalA = updated.reduce((sum, p) => sum + p.adults, 0)
    const totalC = updated.reduce((sum, p) => sum + p.children, 0)
    setSearch((s) => ({ ...s, adults: totalA, children: totalC }))
    setSelectedRooms((prev) => {
      const next = { ...prev }
      delete next[roomIdx]
      return next
    })
  }

  function updateRoomChildAges(roomIdx: number, newAges: ChildAge[]) {
    const updated = roomParties.map((p, i) =>
      i === roomIdx ? { ...p, child_ages: newAges } : { ...p }
    )
    setCustomParties(updated)
    if (curRooms === 1) setChildAges(newAges)
  }

  function addRoom() {
    if (curRooms >= 10) return
    const nextRooms = curRooms + 1
    const newParty: RoomParty = { adults: 2, children: 0, child_ages: [] }
    const updated = [...roomParties, newParty]
    setCustomParties(updated)
    const totalA = updated.reduce((sum, p) => sum + p.adults, 0)
    const totalC = updated.reduce((sum, p) => sum + p.children, 0)
    setSearch((s) => ({ ...s, rooms: nextRooms, adults: totalA, children: totalC }))
    // carry on with the first room that has nothing chosen yet
    setActiveRoomIndex(updated.findIndex((_, i) => !selectedRooms[i]))
  }

  function removeRoom(roomIdx: number) {
    if (curRooms <= 1) return
    const updated = roomParties.filter((_, i) => i !== roomIdx)
    setCustomParties(updated)
    if (updated.length === 1) setChildAges(updated[0].child_ages || [])
    const totalA = updated.reduce((sum, p) => sum + p.adults, 0)
    const totalC = updated.reduce((sum, p) => sum + p.children, 0)
    setSelectedRooms((prev) => {
      const next: Record<number, { room_type: string; room_type_name: string; meal_plan: string; amount: number; advance_due: number; plan: Plan }> = {}
      let newI = 0
      for (let i = 0; i < curRooms; i++) {
        if (i === roomIdx) continue
        if (prev[i]) next[newI] = prev[i]
        newI++
      }
      return next
    })
    setSearch((s) => ({ ...s, rooms: curRooms - 1, adults: totalA, children: totalC }))
    if (activeRoomIndex >= curRooms - 1) {
      setActiveRoomIndex(Math.max(0, curRooms - 2))
    }
  }

  function applySameForAllRooms() {
    const curSel = selectedRooms[activeRoomIndex]
    if (!curSel) return
    const rtName = curSel.room_type
    const rtData = results[rtName]
    const totalAvail = rtData?.rooms_left ?? 0
    if (totalAvail < curRooms) {
      setSameRoomError(t("Only {n} rooms available for {roomType}.", { n: totalAvail, roomType: curSel.room_type_name }))
      return
    }
    setSameRoomError(null)
    const updated: Record<number, { room_type: string; room_type_name: string; meal_plan: string; amount: number; advance_due: number; plan: Plan }> = {}
    for (let i = 0; i < curRooms; i++) {
      const roomQuotes = multiRoomResults?.rooms?.[i]
      const matchingQuote = roomQuotes?.find((r) => r.room_type === rtName)
      const matchingPlan = matchingQuote?.plans?.find((p) => p.meal_plan === curSel.meal_plan)
      updated[i] = {
        room_type: curSel.room_type,
        room_type_name: curSel.room_type_name,
        meal_plan: curSel.meal_plan,
        amount: matchingPlan ? matchingPlan.amount_after_tax : curSel.amount,
        advance_due: matchingPlan ? (matchingPlan.advance_due || 0) : curSel.advance_due,
        plan: matchingPlan ?? curSel.plan,
      }
    }
    setSelectedRooms(updated)
  }

  const [results, setResults] = useState<Record<string, StayResult>>({})
  const [loadingRates, setLoadingRates] = useState(false)
  const [ratesFailed, setRatesFailed] = useState(false)
  // multi-room keeps ages on each party; single-room uses the global list
  const agesMissing = (search.rooms || 1) > 1
    ? roomParties.some(
        (p) => p.children > 0 && !agesToSend(sizeAges(p.child_ages || [], p.children)),
      )
    : search.children > 0 && !agesToSend(childAges)
  // which header or filter panel is open, and the pop-ups
  const [open, setOpen] = useState<"dates" | "guests" | "rooms" | "meals" | "sort" | null>(null)
  const [about, setAbout] = useState(false)
  const [promoOpen, setPromoOpen] = useState(false)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [roomInfo, setRoomInfo] = useState<Room | null>(null)
  const [rateInfo, setRateInfo] = useState<{ rt: Room; plan: Plan } | null>(null)
  const [roomFilter, setRoomFilter] = useState<string[]>([])
  const [sort, setSort] = useState<"low" | "high">("low")
  const [mealFilter, setMealFilter] = useState<string | null>(null)
  const [availableOnly, setAvailableOnly] = useState(false)
  const [selected, setSelected] = useState<{ room_type: string; meal_plan: string } | null>(null)
  // a booking link (#560): ?room=<room type>&plan=<meal plan>&src=<tag>.
  // The room and plan are picked once, on the first results; the tag goes
  // with the booking (utm_source when there is no src).
  const linkRef = useRef(new URLSearchParams(location.search))
  const linkPick = useRef<{ room: string; plan: string | null } | null>(
    linkRef.current.get("room") ? { room: linkRef.current.get("room")!, plan: linkRef.current.get("plan") } : null)
  const sourceTag = linkRef.current.get("src") || linkRef.current.get("utm_source") || ""
  const [lightbox, setLightbox] = useState<{ photos: Photo[]; start: number; title: string } | null>(null)
  const [form, setForm] = useState<GuestForm>({ first_name: "", last_name: "", phone: "", email: "", special_requests: "", marketing_consent: 0 })
  // experience add-ons the guest picked: docname -> quantity
  const [addons, setAddons] = useState<Record<string, number>>({})
  const [voucher, setVoucher] = useState("")
  const [appliedVoucher, setAppliedVoucher] = useState("")
  const [voucherMsg, setVoucherMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [done, setDone] = useState<Booked | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorRoomIndex, setErrorRoomIndex] = useState<number | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  const checkOut = search.check_out_date
  const nights = nightsBetween(search.check_in_date, checkOut)

  useEffect(() => {
    setData(null)
    setProperty(null)
    setResults({})
    setError(null)
    setErrorRoomIndex(null)
    setLoadFailed(false)
    callGuest<{
      mode: string
      property?: string
      sites?: typeof sites
      listing_slug?: string
      properties?: PropertyCard[]
      radius_km?: number[]
      ui_locale?: { currency_symbol?: string; locale?: string }
    }>("kamra.public_api.catalog_index", propertySlug ? { property_slug: propertySlug } : {})
      .then((idx) => {
        setCatalogMode(idx.mode)
        if (idx.mode === "single_listing" && idx.listing_slug) {
          navigateRef.current(`/stay/${idx.listing_slug}`, { replace: true })
          return null
        }
        if (idx.mode === "properties") {
          // nothing to show until the guest picks a property
          adoptUiLocale(idx.ui_locale)
          setProperties(idx.properties ?? [])
          setRadii(idx.radius_km ?? [])
          return null
        }
        if (idx.mode === "sites" && idx.sites) {
          setSites(idx.sites)
        }
        const p = idx.property
        if (!p) return getDefaultProperty().then((name) => ({ p: name, idx }))
        return { p, idx }
      })
      .then((ctx) => {
        if (!ctx) return
        const p = typeof ctx === "object" && "p" in ctx ? ctx.p : ctx
        setProperty(p)
        return callGuest<Showcase>("kamra.public_api.showcase", { property: p })
      })
      .then((d) => {
        if (!d) return
        adoptUiLocale((d as unknown as { ui_locale?: { currency_symbol?: string; locale?: string } }).ui_locale)
        setPrivacyTerms((d as unknown as { ui_locale?: { privacy_authority?: string } }).ui_locale)
        setHotelNames((d as unknown as { arabic_names?: Record<string, string> }).arabic_names ?? {})
        setData(d)
        if (d.property?.auto_expand_search) {
          setOpen("dates")
        }
      })
      .catch(() => setLoadFailed(true))
  }, [propertySlug])

  // stay state lives in the URL - shareable, crawlable, UTM params kept
  useEffect(() => {
    const qs = new URLSearchParams(location.search)
    qs.delete("check_in_date")
    qs.delete("check_out_date")
    qs.delete("checkin")
    qs.delete("checkout")
    qs.delete("adults")
    qs.delete("children")
    qs.delete("rooms")
    if (propertySlug && !slugInPath) qs.set("property", propertySlug)
    const query = qs.toString()
    const roomsPart = (search.rooms || 1) > 1 ? `/${search.rooms}` : ""
    const target = `/book/${search.check_in_date}/${checkOut}/${search.adults}/${search.children}${roomsPart}${query ? `?${query}` : ""}`
    if (location.pathname + (location.search || "") !== target) {
      navigate(target, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, checkOut])

  // SEO: title, description, canonical, and schema.org Hotel JSON-LD
  useEffect(() => {
    if (!data) return
    const p = data.property
    const minPrice = Math.min(...data.room_types.map((r) => r.base_price))
    document.title = p.meta_title || t("{property} in {city} · book direct from {price} per night", {
      property: p.property_name, city: p.city, price: money(minPrice),
    })
    setMetaTag(
      "description",
      p.meta_description ||
        t("{property} in {city}: {count} room types from {price} per night. Best-rate direct booking, pay at hotel. {description}", {
          property: p.property_name, city: p.city, count: data.room_types.length,
          price: money(minPrice), description: p.description ?? "",
        }).slice(0, 158),
    )
    if (p.og_image) {
      setMetaTag("og:image", p.og_image)
    }
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
    if (!canonical) {
      canonical = document.createElement("link")
      canonical.rel = "canonical"
      document.head.appendChild(canonical)
    }
    canonical.href = `${window.location.origin}/book${propertySlug ? `?property=${encodeURIComponent(propertySlug)}` : ""}`

    const isStr = p.property_kind === "Short Term Rental"
    const schemaType = isStr ? "VacationRental" : "Hotel"
    const offerType = isStr ? "Accommodation" : "HotelRoom"
    const jsonld = {
      "@context": "https://schema.org",
      "@type": schemaType,
      name: p.property_name,
      description: p.description ?? undefined,
      image: p.hero_image ?? undefined,
      logo: p.logo_url ?? undefined,
      telephone: p.phone
        ? formatPhoneTel(p.phone, p.country)
        : undefined,
      address: {
        "@type": "PostalAddress",
        addressLocality: p.city,
        addressRegion: p.state,
        addressCountry: "IN",
      },
      checkinTime: p.checkin_time?.slice(0, 5),
      checkoutTime: p.checkout_time?.slice(0, 5),
      amenityFeature: p.amenities.map((a) => ({
        "@type": "LocationFeatureSpecification",
        name: a,
      })),
      makesOffer: data.room_types.map((rt) => ({
        "@type": "Offer",
        name: rt.room_type_name,
        priceCurrency: locale().currency || undefined,
        price: rt.base_price,
        itemOffered: {
          "@type": offerType,
          name: rt.room_type_name,
          occupancy: {
            "@type": "QuantitativeValue",
            maxValue: rt.adults_capacity,
          },
        },
      })),
    }
    let script = document.getElementById("kamra-jsonld") as HTMLScriptElement | null
    if (!script) {
      script = document.createElement("script")
      script.id = "kamra-jsonld"
      script.type = "application/ld+json"
      document.head.appendChild(script)
    }
    script.textContent = JSON.stringify(jsonld)
  }, [data, t])

  useEffect(() => {
    if (!property || catalogMode === "sites") return
    setLoadingRates(true)
    const t = setTimeout(fetchResults, 300)
    return () => clearTimeout(t)
  }, [property, search, checkOut, catalogMode, childAgesState, appliedVoucher, customParties])

  function fetchResults() {
    if (!property) return
    setLoadingRates(true)
    setRatesFailed(false)
    const curRooms = search.rooms || 1
    const partyList = roomParties.map((p) => ({
      adults: p.adults,
      children: p.children,
      child_ages: agesToSend(sizeAges(p.child_ages || [], p.children)),
    }))
    const trackSearch = () => trackEvent("search", {
      check_in_date: search.check_in_date,
      check_out_date: checkOut,
      adults: search.adults,
      children: search.children,
      rooms: curRooms,
    })

    if (curRooms > 1) {
      callGuest<{
        multi_room: boolean
        rooms: StayResult[][]
        inventory: Record<string, number>
      }>("kamra.public_api.search_stay", {
        property,
        check_in_date: search.check_in_date,
        check_out_date: checkOut,
        rooms: partyList,
        pets: search.pets,
        voucher_code: appliedVoucher || undefined,
      }).then((resp) => {
        if (resp && resp.multi_room && Array.isArray(resp.rooms)) {
          setMultiRoomResults(resp)
          trackSearch()
          const activeRows = resp.rooms[activeRoomIndex] || resp.rooms[0] || []
          const map: Record<string, StayResult> = {}
          activeRows.forEach((r) => (map[r.room_type] = r))
          setResults(map)
          // rooms already chosen take the new quote, or are dropped when
          // these dates can no longer sell them
          setSelectedRooms((prev) => {
            const next: typeof prev = {}
            Object.entries(prev).forEach(([i, s]) => {
              const r = resp.rooms[Number(i)]?.find((x) => x.room_type === s.room_type)
              const plan = plansOf(r).find((x) => x.meal_plan === s.meal_plan)
              if (canReserve(r) && plan)
                next[Number(i)] = { ...s, amount: plan.amount_after_tax, advance_due: plan.advance_due || 0, plan }
            })
            return next
          })
        }
      }).catch((e) => {
        setResults({})
        setMultiRoomResults(null)
        setRatesFailed(true)
        const idx = roomIndexFromError(e)
        if (idx != null) {
          setError(serverError(e))
          setErrorRoomIndex(idx)
        }
      }).finally(() => setLoadingRates(false))
      return
    }

    callGuest<StayResult[]>("kamra.public_api.search_stay", {
      property,
      check_in_date: search.check_in_date,
      check_out_date: checkOut,
      adults: search.adults,
      children: search.children,
      child_ages: agesToSend(childAges),
      pets: search.pets,
      voucher_code: appliedVoucher || undefined,
    }).then((rows) => {
      setMultiRoomResults(null)
      const map: Record<string, StayResult> = {}
      rows.forEach((r) => (map[r.room_type] = r))
      setResults(map)
      trackSearch()
      // a selection the new search can no longer sell is dropped
      const pick = linkPick.current
      if (pick) {
        linkPick.current = null
        const r = map[pick.room]
        const plans = plansOf(r)
        const plan = plans.find((p) => p.meal_plan === pick.plan) ?? (pick.plan ? undefined : plans[0])
        if (canReserve(r) && plan) {
          setSelected({ room_type: pick.room, meal_plan: plan.meal_plan })
          setTimeout(() => document.getElementById("stay-results")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0)
          return
        }
      }
      setSelected((s) => {
        if (!s) return s
        const r = map[s.room_type]
        return canReserve(r) && plansOf(r).some((p) => p.meal_plan === s.meal_plan) ? s : null
      })
    }).catch(() => {
      setResults({})
      setMultiRoomResults(null)
      setRatesFailed(true)
    }).finally(() => setLoadingRates(false))
  }

  useEffect(() => {
    if (multiRoomResults && multiRoomResults.rooms && multiRoomResults.rooms[activeRoomIndex]) {
      const activeRows = multiRoomResults.rooms[activeRoomIndex] || []
      const map: Record<string, StayResult> = {}
      activeRows.forEach((r) => (map[r.room_type] = r))
      setResults(map)
    }
  }, [activeRoomIndex, multiRoomResults])

  useEffect(() => {
    const curRooms = search.rooms || 1
    if (activeRoomIndex >= curRooms) {
      setActiveRoomIndex(0)
    }
    setSelectedRooms((prev) => {
      const next: typeof prev = {}
      Object.entries(prev).forEach(([idx, val]) => {
        if (Number(idx) < curRooms) next[Number(idx)] = val
      })
      return next
    })
  }, [search.rooms, activeRoomIndex])

  async function applyVoucher() {
    if (!property || !voucher.trim()) return
    try {
      const r = await callGuest<{ ok: boolean; message: string }>("kamra.public_api.check_voucher",
        { property, code: voucher.trim(), nights },
      )
      setVoucherMsg({ ok: r.ok, text: r.message })
      setAppliedVoucher(r.ok ? voucher.trim() : "")
    } catch (e) {
      setVoucherMsg({ ok: false, text: serverError(e) })
      setAppliedVoucher("")
    }
  }

  // one key per booking attempt: a retry of the same request (double tap,
  // lost response) replays it, any change to what is booked gets a new key
  const attempt = useRef<{ body: string; key: string } | null>(null)

  async function submitBooking() {
    const isMulti = (search.rooms || 1) > 1
    if (!property) return
    if (!isMulti && !selected) return
    if (isMulti && Object.keys(selectedRooms).length < (search.rooms || 1)) return
    setBusy(true)
    setError(null)
    setErrorRoomIndex(null)

    if (isMulti && roomParties.some((p) => p.adults < 1)) {
      const badIdx = roomParties.findIndex((p) => p.adults < 1)
      setError(t("Each room must have at least 1 adult."))
      setErrorRoomIndex(badIdx >= 0 ? badIdx : null)
      setBusy(false)
      return
    }

    const roomsPayload = isMulti
      ? Object.entries(selectedRooms).map(([idx, sel]) => {
          const party = roomParties[Number(idx)] || { adults: 2, children: 0 }
          return {
            room_type: sel.room_type,
            meal_plan: sel.meal_plan,
            adults: party.adults,
            children: party.children,
            child_ages: agesToSend(sizeAges(party.child_ages || [], party.children)),
          }
        })
      : undefined

    const body = {
      property,
      room_type: isMulti ? selectedRooms[0]?.room_type : selected?.room_type,
      check_in_date: search.check_in_date,
      check_out_date: checkOut,
      adults: search.adults,
      children: search.children,
      child_ages: agesToSend(childAges),
      pets: search.pets,
      guest_name: `${form.first_name.trim()} ${form.last_name.trim()}`,
      phone: form.phone,
      email: form.email,
      special_requests: form.special_requests,
      marketing_consent: form.marketing_consent,
      meal_plan: isMulti ? selectedRooms[0]?.meal_plan : selected?.meal_plan,
      voucher_code: appliedVoucher,
      source_tag: sourceTag || undefined,
      rooms: roomsPayload,
      addons: Object.entries(addons)
        .filter(([, qty]) => qty > 0)
        .map(([experience, qty]) => ({ experience, qty })),
    }
    const fingerprint = JSON.stringify(body)
    if (attempt.current?.body !== fingerprint)
      attempt.current = { body: fingerprint, key: newIdempotencyKey() }

    try {
      const res = await callGuest<{
        reservation: string
        reservations?: string[]
        group_booking?: string
        amount_after_tax: number
        advance_due: number
        balance_at_hotel: number
        status: string
      }>("kamra.public_api.book", { ...body, idempotency_key: attempt.current.key })
      setDone({
        reservation: res.reservation,
        reservations: res.reservations,
        group_booking: res.group_booking,
        amount: res.amount_after_tax,
        advance_due: Number(res.advance_due || 0),
        balance_at_hotel: Number(res.balance_at_hotel ?? res.amount_after_tax ?? 0),
        status: res.status,
      })
      attempt.current = null
      trackEvent("purchase", {
        transaction_id: res.group_booking || res.reservation,
        value: res.amount_after_tax,
        currency: locale().currency,
        check_in_date: search.check_in_date,
        check_out_date: checkOut,
        adults: search.adults,
        children: search.children,
        rooms: search.rooms || 1,
      })
    } catch (e) {
      setError(serverError(e))
      setErrorRoomIndex(roomIndexFromError(e))
    } finally {
      setBusy(false)
    }
  }

  function startBooking() {
    const multi = (search.rooms || 1) > 1
    const value = multi
      ? Object.values(selectedRooms).reduce((sum, r) => sum + (r.amount || 0), 0)
      : selected && plansOf(results[selected.room_type]).find((pl) => pl.meal_plan === selected.meal_plan)?.amount_after_tax
    trackEvent("begin_checkout", {
      value,
      currency: locale().currency,
      check_in_date: search.check_in_date,
      check_out_date: checkOut,
      adults: search.adults,
      children: search.children,
      rooms: search.rooms || 1,
    })
    setError(null)
    setErrorRoomIndex(null)
    navigate(location.pathname + location.search, { state: { step: "confirm" } })
  }

  // "Confirm booking" is a step of its own in the browser's history, so Back
  // returns to the rooms. It needs a selection: without one (a refresh, or
  // prices that changed) the page is the room list again.
  const isMulti = curRooms > 1
  const totalRooms = curRooms
  const selPlan = selected ? plansOf(results[selected.room_type]).find((pl) => pl.meal_plan === selected.meal_plan) : null
  const wantsConfirm = (location.state as { step?: string } | null)?.step === "confirm"
  const confirming = wantsConfirm && (isMulti ? Object.keys(selectedRooms).length === totalRooms : !!selPlan)
  useEffect(() => {
    if (wantsConfirm && !confirming && data && !loadingRates)
      navigateRef.current(location.pathname + location.search, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsConfirm, confirming, data, loadingRates])
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [confirming, done])
  useEffect(() => {
    if (wantsConfirm || !done) return
    setDone(null)
    setSelected(null)
    setSelectedRooms({})
    fetchResults()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsConfirm, done])

  if (!data && catalogMode === "properties" && !loadFailed)
    return (
      <PropertyChooser
        properties={properties}
        radii={radii}
        search={search}
        setSearch={setSearch}
        stayPath={`/${search.check_in_date}/${checkOut}/${search.adults}/${search.children}`}
        query={new URLSearchParams([...new URLSearchParams(location.search)].filter(([k]) => k !== "property")).toString()}
      />
    )

  if (loadFailed)
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4">
        <div className="max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center">
          <CalendarDays className="mx-auto size-10 text-zinc-300" aria-hidden />
          <h1 className="mt-4 text-xl font-semibold text-zinc-900">
            {propertySlug ? t("We couldn't find that property") : t("Online booking isn't available right now")}
          </h1>
          <p className="mt-2 text-sm text-zinc-500">
            {propertySlug
              ? t("The link may be out of date. See all the places you can book here.")
              : t("Please try again in a few minutes, or contact the property directly.")}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            {propertySlug ? (
              <Button onClick={() => navigate("/book")}>{t("See all properties")}</Button>
            ) : (
              <Button onClick={() => window.location.reload()}>{t("Try again")}</Button>
            )}
          </div>
        </div>
      </div>
    )

  if (!data)
    return (
      <div className="min-h-screen bg-zinc-50" aria-busy="true" aria-label={t("Loading…")}>
        <div className="h-16 border-b border-zinc-200 bg-white" />
        <div className="mx-auto max-w-6xl animate-pulse px-4 py-6 sm:px-6">
          <div className="h-64 rounded-2xl bg-zinc-200 sm:h-[420px]" />
          <div className="mt-6 h-8 w-72 max-w-full rounded bg-zinc-200" />
          <div className="mt-3 h-4 w-96 max-w-full rounded bg-zinc-200" />
          <div className="mt-8 h-56 rounded-2xl bg-zinc-200" />
        </div>
      </div>
    )

  const p = data.property
  const minNights = p.minimum_nights || 1
  const isStr = p.property_kind === "Short Term Rental"
  const bookCta =
    p.booking_mode === "Request to Book"
      ? t("Request to book")
      : p.payment_mode === "Full online"
        ? t("Confirm & pay")
        : isStr
          ? t("Book this listing")
          : t("Confirm booking")

  // Property photos: the hero image first, then the gallery, then room and
  // site covers.
  const hotelPhotos: Photo[] = [
    ...(p.hero_image ? [{ url: p.hero_image, caption: null }] : []),
    ...(p.gallery ?? []),
    ...data.room_types.flatMap((rt) => imagesOf(rt.media)),
    ...sites.filter((s) => s.cover_image).map((s) => ({ url: s.cover_image!, caption: s.name })),
  ].filter((ph, i, arr) => ph.url && arr.findIndex((x) => x.url === ph.url) === i)

  const fmtDay = (iso: string) =>
    (parseDate(iso) ?? new Date()).toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "short" })
  const fmtShort = (iso: string) =>
    (parseDate(iso) ?? new Date()).toLocaleDateString(lang, { day: "numeric", month: "short" })
  const nightsLabel = tn(nights, "{n} night", "{n} nights")
  const partyLabel = (party: { adults: number; children: number }) =>
    tn(party.adults, "{n} adult", "{n} adults") +
    (party.children > 0 ? `${t(", ")}${tn(party.children, "{n} child", "{n} children")}` : "")
  const guestsLabel = `${tn(totalRooms, "{n} room", "{n} rooms")}${t(", ")}${partyLabel(search)}`
  const mealPlanOf = (mp: string) => data.meal_plans.find((m) => m.name === mp)
  const mealLabel = (mp: string) => (mp ? translate(mealPlanOf(mp)?.label ?? mp) : t("Room only"))

  // Cancellation terms from the property's real policy (the same rules as
  // cancellation_preview): free while more than free_cancel_days remain
  // before arrival. Tiered policies are not in the payload, so they get no
  // claim at all; peak dates sold non-refundable say so per room.
  const freeUntil = addDays(search.check_in_date, -p.free_cancel_days)
  const lateTerms = p.cancellation_fee === "Full Stay" ? t("Non-refundable") : t("Cancellation fee: first night")
  const cancelTerms = (r?: StayResult): Terms | null =>
    r?.quote?.stay_rules?.non_refundable
      ? { free: false, text: t("Non-refundable") }
      : p.has_cancellation_tiers
        ? null
        : p.cancellation_fee === "None" || !p.free_cancel_days
          ? { free: true, text: t("Free cancellation") }
          : freeUntil >= todayPlus(0)
            ? { free: true, text: t("Free cancellation until {date}", { date: fmtDay(freeUntil) }), until: freeUntil, after: lateTerms }
            : { free: false, text: lateTerms }

  // the benefits strip - each line from a real setting
  const trust: { icon: typeof Check; text: string }[] = [
    ...(p.payment_mode === "Pay at hotel" ? [{ icon: Wallet, text: t("No payment today, pay at the property") }] : []),
    ...(p.has_cancellation_tiers ? [] : p.cancellation_fee === "None" || !p.free_cancel_days
      ? [{ icon: ShieldCheck, text: t("Free cancellation") }]
      : [{ icon: ShieldCheck, text: tn(p.free_cancel_days,
          "Free cancellation up to {n} day before arrival", "Free cancellation up to {n} days before arrival") }]),
    ...(p.booking_mode !== "Request to Book" ? [{ icon: Zap, text: t("Instant confirmation") }] : []),
    { icon: Clock, text: t("Check-in from {in}, check-out by {out}", { in: p.checkin_time.slice(0, 5), out: p.checkout_time.slice(0, 5) }) },
  ].slice(0, 3)

  // --- the offers: every room with every rate it can be sold at -------------
  const roomOf = (name: string) => data.room_types.find((r) => r.name === name)
  const activeParty = roomParties[activeRoomIndex] || { adults: 2, children: 0 }
  /** Rooms of this type left for the room being chosen, after the others. */
  const leftFor = (rt: Room) => Math.max(0, (results[rt.name]?.rooms_left ?? 0) - (isMulti
    ? Object.entries(selectedRooms).filter(([i, s]) => Number(i) !== activeRoomIndex && s.room_type === rt.name).length
    : 0))
  const sellable = (rt: Room) => canReserve(results[rt.name]) && leftFor(rt) > 0
  const mealChoices = [...new Set(data.room_types.flatMap((rt) => plansOf(results[rt.name]).map((pl) => pl.meal_plan)))]
  const byPrice = (a: number, b: number) => (sort === "low" ? a - b : b - a)
  const offers = data.room_types.filter(sellable).map((rt) => ({
    rt,
    plans: plansOf(results[rt.name])
      .filter((pl) => mealFilter === null || pl.meal_plan === mealFilter)
      .sort((a, b) => byPrice(a.amount_after_tax, b.amount_after_tax)),
  }))
  const allOffers = offers.reduce((n, o) => n + plansOf(results[o.rt.name]).length, 0)
  const shown = offers
    .filter((o) => o.plans.length > 0 && (!roomFilter.length || roomFilter.includes(o.rt.name)))
    .sort((a, b) => byPrice(a.plans[0].amount_after_tax, b.plans[0].amount_after_tax))
  const shownOffers = shown.reduce((n, o) => n + o.plans.length, 0)
  const notSold = availableOnly ? [] : data.room_types.filter((rt) => !sellable(rt) && (!roomFilter.length || roomFilter.includes(rt.name)))
  const filtered = mealFilter !== null || roomFilter.length > 0
  // the lowest total for these dates, from the rooms that need no approval
  const cheapest = data.room_types
    .filter((rt) => sellable(rt) && !results[rt.name]?.needs_confirmation)
    .flatMap((rt) => plansOf(results[rt.name]).map((plan) => ({ rt, plan })))
    .reduce<{ rt: Room; plan: Plan } | null>((m, o) => (!m || o.plan.amount_after_tax < m.plan.amount_after_tax ? o : m), null)
  const pick = !isMulti && !filtered && offers.length > 1 ? cheapest : null
  const waiting = loadingRates && Object.keys(results).length === 0

  const isOn = (rt: Room, plan: Plan) => {
    const cur = isMulti ? selectedRooms[activeRoomIndex] : selected
    return cur?.room_type === rt.name && cur?.meal_plan === plan.meal_plan
  }
  function choose(rt: Room, plan: Plan) {
    const on = isOn(rt, plan)
    if (!isMulti) return setSelected(on ? null : { room_type: rt.name, meal_plan: plan.meal_plan })
    if (on)
      return setSelectedRooms((prev) => {
        const next = { ...prev }
        delete next[activeRoomIndex]
        return next
      })
    setSelectedRooms((prev) => ({
      ...prev,
      [activeRoomIndex]: {
        room_type: rt.name, room_type_name: rt.room_type_name, meal_plan: plan.meal_plan,
        amount: plan.amount_after_tax, advance_due: plan.advance_due || 0, plan,
      },
    }))
    const next = Array.from({ length: totalRooms }, (_, i) => i).find((i) => i !== activeRoomIndex && !selectedRooms[i])
    if (next !== undefined) {
      setActiveRoomIndex(next)
      document.getElementById("stay-results")?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }

  // --- what the guest has chosen --------------------------------------------
  const chosen: ChosenRoom[] = isMulti
    ? Object.entries(selectedRooms).map(([i, s]) => {
        const n = Number(i)
        const rt = roomOf(s.room_type)
        return {
          key: i, rt, title: `${t("Room {n}", { n: n + 1 })}: ${localName(s.room_type_name)}`, meal: mealLabel(s.meal_plan),
          guests: partyLabel(roomParties[n] || { adults: 2, children: 0 }), plan: s.plan,
          terms: cancelTerms(multiRoomResults?.rooms?.[n]?.find((r) => r.room_type === s.room_type)),
          error: matchesRoomError(error, n, s.room_type_name, s.room_type, errorRoomIndex) ? error : null,
          reservation: done?.reservations?.[n],
        }
      })
    : selected && selPlan
      ? [{
          key: "0", rt: roomOf(selected.room_type), title: localName(roomOf(selected.room_type)?.room_type_name ?? ""),
          meal: mealLabel(selected.meal_plan), guests: partyLabel(search), plan: selPlan, terms: cancelTerms(results[selected.room_type]),
        }]
      : []
  const total = chosen.reduce((s, r) => s + r.plan.amount_after_tax, 0)
  const due = chosen.reduce((s, r) => s + (r.plan.advance_due || 0), 0)
  const complete = chosen.length === totalRooms

  const stayQuery: StayQuery = {
    property: p.name,
    check_in_date: search.check_in_date,
    check_out_date: checkOut,
    adults: activeParty.adults,
    children: activeParty.children,
    child_ages: agesToSend(sizeAges(activeParty.child_ages || [], activeParty.children)),
    pets: isMulti && activeRoomIndex > 0 ? 0 : search.pets,
    voucher_code: appliedVoucher || undefined,
  }
  const setDates = (check_in_date: string, check_out_date: string) => {
    setSearch((s) => ({ ...s, check_in_date, check_out_date }))
    setOpen(null)
  }
  const askDates = () => {
    window.scrollTo({ top: 0, behavior: "smooth" })
    setOpen("dates")
  }
  const place = placeLine(p.property_name, p.address_line, p.city, p.state)
  const name = localName(p.property_name)

  const promo = (look: "pill" | "field") =>
    appliedVoucher ? (
      <p className={"flex items-center gap-2 text-sm text-emerald-700 " + (look === "pill" ? "h-11 rounded-full border border-emerald-600 bg-emerald-50 px-4" : "")}>
        <Tag className="size-4 shrink-0" aria-hidden />
        <b className="truncate font-semibold"><bdi>{appliedVoucher.toUpperCase()}</bdi></b>
        <button type="button" aria-label={t("Remove promo code")} className="ms-auto flex size-8 items-center justify-center rounded-full hover:bg-emerald-100"
          onClick={() => { setAppliedVoucher(""); setVoucher(""); setVoucherMsg(null) }}><X className="size-4" aria-hidden /></button>
      </p>
    ) : (
      <div className="relative">
        <div className="flex h-11 items-center overflow-hidden rounded-full border border-zinc-300 bg-white ps-4 focus-within:border-brand-600">
          <Tag className="size-4 shrink-0 text-zinc-500" aria-hidden />
          <input aria-label={t("Promo code")} placeholder={t("Promo code")} value={voucher}
            className={"min-w-0 bg-transparent px-2 text-base outline-none placeholder:text-zinc-500 md:text-sm " + (look === "pill" ? "w-28" : "flex-1")}
            onChange={(e) => { setVoucher(e.target.value); setVoucherMsg(null) }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void applyVoucher() } }} />
          <button type="button" disabled={!voucher.trim()} onClick={applyVoucher}
            className="h-full shrink-0 bg-brand-600 px-5 text-sm font-semibold text-[#fff] hover:bg-brand-700 disabled:bg-zinc-100 disabled:text-zinc-500">{t("Apply")}</button>
        </div>
        {voucherMsg && !voucherMsg.ok && (
          <p role="alert" className={"text-sm text-rose-700 " + (look === "pill" ? "absolute start-0 top-full z-10 mt-2 w-64 rounded-xl border border-rose-200 bg-white p-3 shadow-lg" : "mt-2")}>{translate(voucherMsg.text)}</p>
        )}
      </div>
    )

  const half = "flex min-h-12 min-w-0 flex-1 flex-col items-start justify-center rounded-full px-4 text-start hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-600"
  const header = (
    <header className="z-40 bg-white shadow-sm xl:sticky xl:top-0">
      <div className="mx-auto flex max-w-[1340px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 md:px-5 xl:h-[84px] xl:flex-nowrap xl:py-0">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {p.logo_url
            ? <img src={p.logo_url} alt={t("{property} logo", { property: name })} className="h-11 w-14 shrink-0 object-contain" />
            : <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-600 font-semibold text-[#fff]" aria-hidden>{initials(p.property_name)}</span>}
          <div className="min-w-0">
            <h1 className="line-clamp-2 text-base font-semibold leading-snug text-zinc-900 rtl:leading-relaxed md:truncate md:text-lg">{name}</h1>
            <button type="button" onClick={() => setAbout(true)}
              className="mt-1 inline-flex min-h-6 items-center whitespace-nowrap rounded-lg border border-brand-600 px-2.5 text-xs font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
              {isStr ? t("About the property") : t("About the hotel")}
            </button>
          </div>
        </div>
        <div className="order-3 w-full md:mx-auto md:max-w-xl xl:order-none xl:w-auto xl:max-w-none">
          <div className="flex items-center rounded-full border border-zinc-300 bg-white p-1 shadow-sm">
            <Dropdown open={open === "dates"} onClose={() => setOpen(null)} title={t("Your dates")} width="w-[44rem]" align="center"
              button={
                <button type="button" className={half + " w-full"} aria-expanded={open === "dates"} onClick={() => setOpen(open === "dates" ? null : "dates")}>
                  <span className="text-xs text-zinc-500">{t("Dates")}{" · "}{nightsLabel}</span>
                  <span className="flex max-w-full items-center gap-1.5 whitespace-nowrap text-sm font-medium text-zinc-900 md:text-[15px]">
                    <span className="max-md:hidden">{fmtDay(search.check_in_date)}</span><span className="md:hidden">{fmtShort(search.check_in_date)}</span>
                    <ArrowRight className="size-3.5 shrink-0 text-zinc-500 rtl:rotate-180" aria-label={t("to")} />
                    <span className="max-md:hidden">{fmtDay(checkOut)}</span><span className="md:hidden">{fmtShort(checkOut)}</span>
                  </span>
                </button>
              }>
              <StayCalendar key={search.check_in_date + checkOut} checkIn={search.check_in_date} checkOut={checkOut} minNights={minNights} onApply={setDates} />
            </Dropdown>
            <span className="h-7 w-px shrink-0 bg-zinc-200" aria-hidden />
            <div className="min-w-0 flex-1 xl:flex-none">
              <Dropdown open={open === "guests"} onClose={() => setOpen(null)} title={t("Rooms and guests")} width="w-[22rem]" align="end"
                footer={<button type="button" className={pill.solid + " w-full"} disabled={agesMissing} onClick={() => setOpen(null)}>{t("Done")}</button>}
                button={
                  <button type="button" className={half + " w-full"} aria-expanded={open === "guests"} onClick={() => setOpen(open === "guests" ? null : "guests")}>
                    <span className="max-w-full truncate text-xs text-zinc-500">{t("Rooms and guests")}</span>
                    <span className="max-w-full truncate text-sm font-medium text-zinc-900 md:text-[15px]">{guestsLabel}</span>
                  </button>
                }>
                <GuestPicker parties={roomParties} onParty={updateRoomParty} onAges={updateRoomChildAges} onAdd={addRoom} onRemove={removeRoom} roomsNeeded={minRoomsNeeded}
                  pets={p.pets_allowed ? {
                    value: search.pets, onChange: (pets) => setSearch((s) => ({ ...s, pets })),
                    note: (p.pet_charge || 0) > 0 ? `${money(p.pet_charge || 0)} ${petChargeBasis(p.pet_charge_basis, t)}` : "",
                  } : undefined} />
              </Dropdown>
            </div>
            <button type="button" aria-label={t("Check availability")} disabled={agesMissing}
              onClick={() => { setOpen(null); fetchResults(); document.getElementById("stay-results")?.scrollIntoView({ behavior: "smooth", block: "start" }) }}
              className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[#fff] hover:bg-brand-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
              <Search className="size-4.5" aria-hidden />
            </button>
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 xl:flex-1">
          <div className="max-xl:hidden">{promo("pill")}</div>
          <button type="button" aria-label={t("Promo code")} onClick={() => setPromoOpen(true)}
            className={"flex size-11 items-center justify-center rounded-full xl:hidden " + (appliedVoucher ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-700")}>
            <Tag className="size-4.5" aria-hidden />
          </button>
          <LanguageSwitcher className="h-11 !rounded-full !border-0 !bg-zinc-100 !px-3 !text-sm [&>select]:w-24 max-md:!px-2.5 max-md:[&>select]:w-[5.75rem] max-md:[&>svg]:hidden" />
        </div>
      </div>
    </header>
  )

  const filterPill = (on: boolean) =>
    "inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full border bg-white px-4 text-sm font-medium shadow-sm hover:border-brand-600 " +
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 " + (on ? "border-brand-600 text-brand-700" : "border-zinc-200 text-zinc-800")
  const choice = "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-2 text-start text-sm text-zinc-800 hover:bg-zinc-50"

  const filters = (
    <div className="sticky top-0 z-20 -mx-4 bg-zinc-100 px-4 py-2 md:-mx-5 md:px-5 xl:top-[84px]">
      <div className="flex flex-wrap items-center gap-2 md:gap-3">
        {data.room_types.length > 1 && (
          <Dropdown open={open === "rooms"} onClose={() => setOpen(null)} title={t("Rooms")}
            button={
              <button type="button" className={filterPill(roomFilter.length > 0)} aria-expanded={open === "rooms"} onClick={() => setOpen(open === "rooms" ? null : "rooms")}>
                <BedDouble className="size-4 max-md:hidden" aria-hidden />{t("Rooms")}{roomFilter.length > 0 && ` (${roomFilter.length})`}<ChevronDown className="size-4" aria-hidden />
              </button>
            }>
            {data.room_types.map((rt) => (
              <label key={rt.name} className={choice}>
                <input type="checkbox" className="size-4.5 accent-brand-600" checked={roomFilter.includes(rt.name)}
                  onChange={(e) => setRoomFilter((f) => (e.target.checked ? [...f, rt.name] : f.filter((x) => x !== rt.name)))} />
                {localName(rt.room_type_name)}
              </label>
            ))}
            <label className={choice + " mt-1 border-t border-zinc-200"}>
              <input type="checkbox" className="size-4.5 accent-brand-600" checked={availableOnly} onChange={(e) => setAvailableOnly(e.target.checked)} />
              {t("Available only")}
            </label>
          </Dropdown>
        )}
        {mealChoices.length > 1 && (
          <Dropdown open={open === "meals"} onClose={() => setOpen(null)} title={t("Meals")}
            button={
              <button type="button" className={filterPill(mealFilter !== null)} aria-expanded={open === "meals"} onClick={() => setOpen(open === "meals" ? null : "meals")}>
                <Utensils className="size-4 max-md:hidden" aria-hidden />{mealFilter === null ? t("Meals") : mealLabel(mealFilter)}<ChevronDown className="size-4" aria-hidden />
              </button>
            }>
            <div role="radiogroup" aria-label={t("Meals")}>
              {[null, ...mealChoices].map((mp) => (
                <button key={mp ?? "all"} type="button" role="radio" aria-checked={mealFilter === mp} className={choice} onClick={() => { setMealFilter(mp); setOpen(null) }}>
                  <Check className={"size-4 text-brand-700 " + (mealFilter === mp ? "" : "invisible")} aria-hidden />{mp === null ? t("All rates") : mealLabel(mp)}
                </button>
              ))}
            </div>
          </Dropdown>
        )}
        <div className="grow max-md:hidden" />
        <Dropdown open={open === "sort"} onClose={() => setOpen(null)} title={t("Sort by")} align="end" width="w-64"
          button={
            <button type="button" className={filterPill(false)} aria-expanded={open === "sort"} onClick={() => setOpen(open === "sort" ? null : "sort")}>
              <span className="max-md:hidden">{sort === "low" ? t("Price: low to high") : t("Price: high to low")}</span><span className="md:hidden">{t("Price")}</span>
              {sort === "low" ? <ArrowUpNarrowWide className="size-4" aria-hidden /> : <ArrowDownWideNarrow className="size-4" aria-hidden />}
            </button>
          }>
          <div role="radiogroup" aria-label={t("Sort by")}>
            {([["low", t("Price: low to high")], ["high", t("Price: high to low")]] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={sort === k} className={choice} onClick={() => { setSort(k); setOpen(null) }}>
                <Check className={"size-4 text-brand-700 " + (sort === k ? "" : "invisible")} aria-hidden />{label}
              </button>
            ))}
          </div>
        </Dropdown>
        <p className="text-sm text-zinc-600 max-lg:hidden" aria-live="polite">{t("Showing {n} of {total} offers", { n: shownOffers, total: allOffers })}</p>
        {filtered && (
          <button type="button" onClick={() => { setMealFilter(null); setRoomFilter([]) }} className="h-11 rounded-full px-3 text-sm font-semibold text-brand-700 hover:underline">{t("Clear all")}</button>
        )}
      </div>
    </div>
  )

  const roomChooser = isMulti && (
    <section className="rounded-2xl border border-zinc-200 bg-white p-4 md:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-zinc-900">{t("Select rooms for your stay")}
          <span className="block text-sm font-normal text-zinc-600">{t("Pick a room type and rate for each room")} · {t("{n} of {total} chosen", { n: chosen.length, total: totalRooms })}</span>
        </h2>
        <div className="flex flex-wrap gap-2">
          {selectedRooms[activeRoomIndex] && (
            <button type="button" onClick={applySameForAllRooms} className={pill.outline + " px-4"}><Copy className="size-4" aria-hidden />{t("Same for all rooms")}</button>
          )}
          <button type="button" onClick={() => { window.scrollTo({ top: 0, behavior: "smooth" }); setOpen("guests") }} className={pill.outline + " px-4"}>{t("Change guests")}</button>
        </div>
      </div>
      {sameRoomError && <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-sm text-rose-700">{sameRoomError}</p>}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("Rooms")}>
        {roomParties.map((party, i) => {
          const s = selectedRooms[i]
          const bad = matchesRoomError(error, i, s?.room_type_name, s?.room_type, errorRoomIndex) || party.adults < 1
          const active = i === activeRoomIndex
          return (
            <button key={i} type="button" role="tab" aria-selected={active} onClick={() => setActiveRoomIndex(i)}
              className={"flex min-h-14 flex-col items-start justify-center rounded-xl border px-4 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 " +
                (bad ? "border-rose-400 bg-rose-50 text-rose-800" : active ? "border-brand-600 bg-brand-50 ring-1 ring-brand-600" : "border-zinc-200 bg-white hover:border-zinc-300")}>
              <span className="flex items-center gap-1.5 font-semibold">{t("Room {n}", { n: i + 1 })}{s && !bad && <Check className="size-4 text-emerald-700" aria-label={t("Selected")} />}{bad && <AlertCircle className="size-4" aria-hidden />}</span>
              <span className="text-xs text-zinc-600">{s ? `${localName(s.room_type_name)} · ${money(s.amount)}` : partyLabel(party)}</span>
            </button>
          )
        })}
      </div>
      {error && matchesRoomError(error, activeRoomIndex, selectedRooms[activeRoomIndex]?.room_type_name, selectedRooms[activeRoomIndex]?.room_type, errorRoomIndex) && (
        <p role="alert" className="mt-3 flex items-center gap-2 text-sm text-rose-700"><AlertCircle className="size-4 shrink-0" aria-hidden />{translate(error)}</p>
      )}
    </section>
  )

  const textLink = "inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-brand-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-600"
  const openPhotos = (rt: Room) => (photos: Photo[]) => setLightbox({ photos, start: 0, title: localName(rt.room_type_name) })
  const detailsLink = (rt: Room) => (
    <button type="button" className={textLink} onClick={() => setRoomInfo(rt)}>{t("View room details")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden /></button>
  )
  const siteLine = (rt: Room) => (data.locations?.length ?? 0) > 1 && rt.location_name && (
    <p className="inline-flex items-center gap-1 text-sm font-medium text-zinc-600"><MapPin className="size-3.5" aria-hidden />{localName(rt.location_name)}</p>
  )

  const rooms = (
    <div id="stay-results" className="scroll-mt-4 space-y-4 xl:scroll-mt-[100px]" aria-busy={loadingRates}>
      {ratesFailed && (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{t("We couldn't load prices for these dates. Try different dates, or contact the property.")}</p>
      )}
      {agesMissing && (
        <button type="button" onClick={() => { window.scrollTo({ top: 0, behavior: "smooth" }); setOpen("guests") }}
          className="w-full rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-start text-sm font-medium text-amber-800">{t("Choose each child's age; this determines the price.")}</button>
      )}
      {roomChooser}
      <div className={"space-y-4 transition-opacity " + (loadingRates && !waiting ? "pointer-events-none opacity-50" : "")}>
        {pick && (
          <section aria-label={t("Our pick for your dates")} className="overflow-hidden rounded-2xl border border-brand-600 bg-brand-600 shadow-md">
            <div className="flex items-center gap-3 px-4 py-3 text-[#fff] md:px-5">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white text-brand-700"><Star className="size-5" aria-hidden /></span>
              <div><h2 className="text-lg font-semibold leading-tight">{t("Our pick for your dates")}</h2><p className="text-sm opacity-90">{t("Lowest total price for {guests}", { guests: guestsLabel })}</p></div>
            </div>
            <div className="flex flex-col gap-4 rounded-t-2xl bg-white p-4 md:flex-row md:gap-5 md:p-5">
              <div className="md:w-64 md:shrink-0">
                <h3 className="mb-2 text-xl font-semibold text-zinc-900">{localName(pick.rt.room_type_name)}</h3>
                <RoomPhoto rt={pick.rt} className="h-44 md:h-40" onOpen={openPhotos(pick.rt)} />
                <div className="mt-2.5"><Capacity rt={pick.rt} />{detailsLink(pick.rt)}</div>
              </div>
              <div className="flex-1 rounded-2xl border md:self-start border-zinc-200">
                <div className="space-y-3 p-4 md:p-5">
                  <h4 className="text-lg font-semibold text-zinc-900">{mealLabel(pick.plan.meal_plan)}</h4>
                  {data.meal_plans.length > 0 && <MealsLine plan={mealPlanOf(pick.plan.meal_plan)} />}
                  <CancelLine terms={cancelTerms(results[pick.rt.name])} />
                </div>
                <p className="flex flex-wrap gap-x-4 rounded-b-2xl border-t border-zinc-200 bg-zinc-50 px-4 py-2.5 text-xs font-medium text-zinc-700 md:px-5">
                  <span className="inline-flex items-center gap-1.5"><Users className="size-4" aria-hidden />{partyLabel(search)}</span>
                  <span className="inline-flex items-center gap-1.5"><Wallet className="size-4" aria-hidden />{(pick.plan.advance_due || 0) > 0 ? t("{amount} due now", { amount: money(pick.plan.advance_due || 0) }) : t("Pay at the property")}</span>
                </p>
              </div>
              <div className="flex flex-col gap-3 max-md:rounded-xl max-md:border max-md:border-brand-100 max-md:bg-brand-50 max-md:p-3 md:w-64 md:shrink-0 md:items-end md:border-s md:border-zinc-200 md:ps-5">
                <Price plan={pick.plan} nights={nights} />
                <SelectButton on={isOn(pick.rt, pick.plan)} disabled={agesMissing} onClick={() => choose(pick.rt, pick.plan)} className="max-md:w-full" />
              </div>
            </div>
          </section>
        )}

        {(allOffers > 1 || filtered) && filters}

        {waiting && [0, 1].map((k) => (
          <div key={k} className="flex animate-pulse flex-col gap-5 rounded-2xl border border-zinc-200 bg-white p-5 lg:flex-row" aria-hidden>
            <div className="h-64 rounded-xl bg-zinc-100 lg:w-[380px]" /><div className="flex-1 space-y-4"><div className="h-32 rounded-2xl bg-zinc-100" /><div className="h-32 rounded-2xl bg-zinc-100" /></div>
          </div>
        ))}

        {!waiting && shown.map(({ rt, plans }) => {
          const r = results[rt.name]
          const left = leftFor(rt)
          return (
            <article key={rt.name} className="overflow-hidden rounded-2xl border border-zinc-200 bg-white lg:grid lg:grid-cols-[26rem_minmax(0,1fr)]">
              <div className="p-4 md:p-5 lg:border-e lg:border-zinc-200 lg:bg-zinc-50">
                <h3 className="text-xl font-semibold leading-tight text-zinc-900 md:text-2xl">{localName(rt.room_type_name)}</h3>
                {siteLine(rt)}
                <RoomPhoto rt={rt} className="mt-3 h-48 md:h-64" onOpen={openPhotos(rt)} />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1"><Capacity rt={rt} />{detailsLink(rt)}</div>
              </div>
              <div className="space-y-3 p-4 max-lg:pt-0 md:p-5">
                {(left <= 3 || r?.needs_confirmation) && (
                  <div className="space-y-1">
                    {left <= 3 && <p className="text-sm font-semibold text-rose-700">{tn(left, "Only {n} room left for these dates", "Only {n} rooms left for these dates")}</p>}
                    <StayNotice row={r} />
                  </div>
                )}
                <ul className="space-y-3">
                  {plans.map((plan) => (
                    <RateBox key={plan.meal_plan} rt={rt} plan={plan} mealPlan={mealPlanOf(plan.meal_plan)} hasMeals={data.meal_plans.length > 0}
                      mealName={mealLabel(plan.meal_plan)} guests={partyLabel(isMulti ? activeParty : search)}
                      nights={nights} terms={cancelTerms(r)} on={isOn(rt, plan)} disabled={agesMissing} stay={stayQuery}
                      best={allOffers > 1 && cheapest?.rt.name === rt.name && cheapest.plan.meal_plan === plan.meal_plan}
                      onSelect={() => choose(rt, plan)} onDetails={() => setRateInfo({ rt, plan })} onPickDates={setDates} />
                  ))}
                </ul>
              </div>
            </article>
          )
        })}

        {!waiting && !ratesFailed && shown.length === 0 && (
          <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-10 text-center">
            <p className="font-semibold text-zinc-900">{filtered && offers.length ? t("No offers match your filters") : t("Nothing is available for these dates")}</p>
            {filtered && offers.length
              ? <button type="button" className={pill.outline + " mt-4"} onClick={() => { setMealFilter(null); setRoomFilter([]) }}>{t("Clear all")}</button>
              : <><p className="mt-1 text-sm text-zinc-600">{t("Try other dates, or fewer guests per room.")}</p><button type="button" className={pill.outline + " mt-4"} onClick={askDates}>{t("Try other dates")}</button></>}
          </div>
        )}

        {!waiting && notSold.length > 0 && (
          <section className="space-y-3 pt-2">
            {!ratesFailed && <h2 className="text-lg font-semibold text-zinc-900">{t("Not available for your dates")}</h2>}
            <ul className="grid gap-3 lg:grid-cols-2">
              {notSold.map((rt) => {
                const r = results[rt.name]
                return (
                  <li key={rt.name} className="flex gap-4 rounded-2xl border border-zinc-200 bg-white p-3">
                    <div className="w-28 shrink-0 md:w-36"><RoomPhoto rt={{ ...rt, media: rt.media.slice(0, 1) }} className="h-24" onOpen={openPhotos(rt)} /></div>
                    <div className="min-w-0 space-y-1">
                      <h3 className="font-semibold text-zinc-900">{localName(rt.room_type_name)}</h3>
                      {r
                        ? <p className="text-sm text-zinc-600">{canReserve(r) ? t("Selected in other rooms (sold out)") : r.rooms_left === 0 ? t("Sold out for these dates") : t("Not available for this search")}</p>
                        : <p className="text-sm text-zinc-600">{t("From {amount} per night", { amount: money(rt.base_price) })}</p>}
                      {r && !canReserve(r) && <StayNotice row={r} />}
                      <div className="flex flex-wrap gap-x-4">{detailsLink(rt)}{!(r && canReserve(r)) && <button type="button" className={textLink} onClick={askDates}>{t("Try other dates")}</button>}</div>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  )

  const places = (
    <section id="stay-results">
      <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">{t("Places to stay")}</h2>
      <p className="mt-1 text-sm text-zinc-600">{t("Pick a villa, then choose a room or the whole house.")}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {sites.map((site) => (
          <Link key={site.slug ?? site.name}
            to={site.slug ? `/stay/${site.slug}/${search.check_in_date}/${checkOut}/${search.adults}/${search.children}` : "/book"}
            className="group overflow-hidden rounded-2xl border border-zinc-200 bg-white transition hover:border-brand-600 hover:shadow-lg">
            <div className="aspect-[4/3] overflow-hidden bg-zinc-200">
              {site.cover_image
                ? <img src={site.cover_image} alt="" loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                : <div className="flex size-full items-center justify-center bg-brand-900 text-4xl font-semibold text-white">{initials(site.name)}</div>}
            </div>
            <div className="p-5">
              <h3 className="text-lg font-semibold text-zinc-900">{localName(site.name)}</h3>
              {(site.address || site.city) && (
                <p className="mt-1 inline-flex items-start gap-1.5 text-sm text-zinc-600"><MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />{site.address || placeLine("", site.city, site.state)}</p>
              )}
              <div className="mt-4 flex items-end justify-between gap-2 border-t border-zinc-200 pt-4">
                <p className="text-sm text-zinc-600"><span className="text-lg font-semibold text-zinc-900">{money(site.from_rate)}</span> / {t("night")}</p>
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700">{tn(site.listing_count ?? site.room_types.length, "{n} listing", "{n} listings")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden /></span>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  )

  const leaveDone = () => navigate(location.pathname + location.search, { replace: true })
  const showBar = catalogMode !== "sites" && !confirming && chosen.length > 0

  return (
    <div className="booking-page min-h-screen bg-zinc-100 text-zinc-900" style={accentVars(p.brand_accent)}>
      {!confirming && header}
      {confirming && (
        <header className="bg-white shadow-sm">
          <div className="mx-auto flex h-[72px] max-w-[1340px] items-center gap-3 px-4 md:px-5">
            {p.logo_url && <img src={p.logo_url} alt="" className="h-11 w-14 shrink-0 object-contain" />}
            <h1 className="line-clamp-2 min-w-0 flex-1 text-base font-semibold leading-snug rtl:leading-relaxed md:text-lg">{name}</h1>
            <LanguageSwitcher className="h-11 !rounded-full !border-0 !bg-zinc-100 !px-3 !text-sm [&>select]:w-24 max-md:!px-2.5 max-md:[&>select]:w-[5.75rem] max-md:[&>svg]:hidden" />
          </div>
        </header>
      )}
      {!confirming && (
        <ul className="flex justify-center gap-x-14 border-b border-brand-100 bg-brand-50 px-4 py-2 text-xs font-semibold text-brand-900 md:py-3 md:text-sm">
          {trust.map(({ icon: Icon, text }, i) => (
            <li key={text} className={"items-center gap-2 " + (i === 0 ? "flex" : i === 1 ? "hidden md:flex" : "hidden lg:flex")}><Icon className="size-4 shrink-0" aria-hidden />{text}</li>
          ))}
        </ul>
      )}

      <main className={"mx-auto max-w-[1340px] px-4 py-4 md:px-5 " + (showBar ? "pb-32" : "")}>
        {done && confirming ? (
          <Confirmation done={done} rooms={chosen} dates={`${fmtDay(search.check_in_date)} ${t("to")} ${fmtDay(checkOut)}`} isStr={isStr} onDone={leaveDone} />
        ) : confirming ? (
          <Checkout data={data} rooms={chosen} from={fmtDay(search.check_in_date)} to={fmtDay(checkOut)} nights={nightsLabel} promo={promo("field")}
            form={form} setForm={setForm} addons={addons} setAddons={setAddons}
            error={chosen.some((r) => r.error) ? null : error} busy={busy} waiting={loadingRates} cta={bookCta} due={due}
            onBack={() => navigate(-1)} onSubmit={submitBooking} />
        ) : catalogMode === "sites" && sites.length > 0 ? places : rooms}
      </main>

      {!(confirming && !done) && (
        <footer className={"px-4 pb-8 text-center text-xs text-zinc-500 " + (showBar ? "pb-32" : "")}>
          <p className="mb-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm">
            {place && <span>{place}</span>}
            {p.phone && <a href={`tel:${formatPhoneTel(p.phone, p.country)}`} className="hover:underline"><bdi dir="ltr">{formatPhoneDisplay(p.phone, p.country)}</bdi></a>}
            <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => setAbout(true)}>{t("Policies and location")}</button>
          </p>
          {t("Wifada PMS by Gulfotel")}
        </footer>
      )}

      {showBar && (
        <div className="fixed inset-x-3 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-md items-center gap-3 rounded-full bg-zinc-900 p-2 text-white shadow-2xl">
          <button type="button" onClick={() => setSummaryOpen(true)} aria-label={t("Your stay")}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-full text-start focus-visible:outline-2 focus-visible:outline-white">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/15"><ChevronUp className="size-5" aria-hidden /></span>
            <span className="min-w-0">
              <span className="block truncate text-lg font-semibold leading-tight tabular-nums">{money(total)}</span>
              <span className="block truncate text-xs opacity-85">
                {isMulti && !complete ? t("{n} of {total} chosen", { n: chosen.length, total: totalRooms }) : due > 0 ? t("{amount} due now", { amount: money(due) }) : t("Taxes and fees included")}
              </span>
            </span>
          </button>
          <button type="button" disabled={!complete || loadingRates} onClick={startBooking} className={pill.solid + " shrink-0 !border-transparent "}>
            {t("Continue")}<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </button>
        </div>
      )}

      {summaryOpen && showBar && (
        <Popup title={t("Your stay")} size="sm" onClose={() => setSummaryOpen(false)}
          footer={<button type="button" disabled={!complete || loadingRates} onClick={() => { setSummaryOpen(false); startBooking() }} className={pill.solid + " w-full"}>{t("Continue")}</button>}>
          <p className="mb-4 text-sm text-zinc-600">{fmtDay(search.check_in_date)} {t("to")} {fmtDay(checkOut)} · {nightsLabel}</p>
          <ul className="mb-5 space-y-3">
            {chosen.map((r) => <li key={r.key} className="text-sm"><b className="block text-base font-semibold text-zinc-900">{r.title}</b><span className="text-zinc-600">{r.meal} · {r.guests}</span><CancelLine terms={r.terms} /></li>)}
          </ul>
          <PriceLines plans={chosen.map((r) => r.plan)} total={t("Total")} />
        </Popup>
      )}
      {promoOpen && (
        <Popup title={t("Promo code")} size="sm" onClose={() => setPromoOpen(false)}>{promo("field")}</Popup>
      )}
      {about && (
        <AboutHotel data={data} photos={hotelPhotos} place={place} onClose={() => setAbout(false)}
          onPhotos={(start) => setLightbox({ photos: hotelPhotos, start, title: name })} />
      )}
      {roomInfo && (
        <RoomDetails rt={roomInfo} onClose={() => setRoomInfo(null)}
          onPhotos={(photos, start) => setLightbox({ photos, start, title: localName(roomInfo.room_type_name) })} />
      )}
      {rateInfo && (() => {
        const terms = cancelTerms(results[rateInfo.rt.name])
        return (
          <RateDetails rt={rateInfo.rt} plan={rateInfo.plan} result={results[rateInfo.rt.name]} mealPlan={mealPlanOf(rateInfo.plan.meal_plan)} hasMeals={data.meal_plans.length > 0}
            mealName={mealLabel(rateInfo.plan.meal_plan)} nights={nights} pets={search.pets} terms={terms}
            bookedDay={fmtDay(todayPlus(0))} arrivalDay={fmtDay(search.check_in_date)} untilDay={terms?.until ? fmtDay(terms.until) : null}
            onClose={() => setRateInfo(null)} />
        )
      })()}
      {lightbox && (
        <Lightbox photos={lightbox.photos} start={lightbox.start} title={lightbox.title} onClose={() => setLightbox(null)} />
      )}
      {property && (
        <TrackingConsent key={property} property={property}
          ga4={data.property.ga4_measurement_id} pixel={data.property.meta_pixel_id} />
      )}
    </div>
  )
}
