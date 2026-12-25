/** What the public booking page knows: the hotel (showcase), its rooms and the
 *  server's quotes. Every amount here comes from the server. */
import type { StayFit } from "../ChildAges"
import { cur, fmtAmount } from "../../lib/money"

export const money = (n: number) => `${cur()}${fmtAmount(n)}`

export interface Photo { url: string; caption: string | null }

export interface Showcase {
  property: {
    name: string
    property_name: string
    description: string | null
    permit_id?: string | null
    logo_url: string | null
    hero_image: string | null
    brand_accent: string | null
    auto_expand_search?: number | boolean
    payment_mode: string
    advance_percent: number
    registration_fee: number
    cleaning_fee: number
    pets_allowed?: number
    pet_charge?: number
    pet_charge_basis?: string
    security_deposit_amount: number
    minimum_nights: number
    free_cancel_days: number
    cancellation_fee: string
    has_cancellation_tiers?: boolean
    /** which rates on the page charge the full stay on cancellation */
    non_refundable_rates?: "" | "some" | "all"
    booking_mode: string
    property_kind: string
    star_category: string | null
    address_line: string | null
    city: string
    state: string
    pincode: string | null
    country?: string | null
    phone: string | null
    google_reviews_url: string | null
    tripadvisor_url: string | null
    amenities: string[]
    checkin_time: string
    checkout_time: string
    privacy_contact?: string | null
    guest_retention_months?: number | null
    driving_directions: string | null
    latitude: number | null
    longitude: number | null
    gallery: Photo[]
    faqs: { question: string; answer: string }[]
    house_rules: string | null
    pets_policy: string | null
    children_policy: string | null
    extra_bed_policy: string | null
    meta_title: string | null
    meta_description: string | null
    og_image: string | null
    page_slug: string | null
    property_slug?: string
    ga4_measurement_id?: string | null
    meta_pixel_id?: string | null
  }
  room_types: {
    name: string
    room_type_name: string
    listing_slug: string | null
    location_slug?: string | null
    description: string | null
    base_price: number
    adults_capacity: number
    children_capacity: number
    max_total_occupants?: number
    bed_type: string | null
    bed_configuration?: string | null
    /** Square metres; 0 when the hotel has not said. */
    room_size?: number
    room_view: string | null
    amenities: string[]
    media: { media_type: string; url: string; caption: string | null }[]
    location_name: string | null
    location_address: string | null
    google_maps_url: string | null
    latitude: number | null
    longitude: number | null
  }[]
  // One pin per distinct site - a single-property hotel gets one entry
  // (the property's own address); a multi-villa portfolio gets
  // one per villa, each listing which room types live there.
  locations: {
    name: string
    slug: string | null
    address: string | null
    google_maps_url: string | null
    latitude: number | null
    longitude: number | null
    phone?: string | null
    cover_image?: string | null
    room_types: string[]
  }[]
  meal_plans: { name: string; code: string; label: string; price_per_adult: number }[]
  experiences: {
    name: string
    experience_name: string
    category: string | null
    price: number
    duration: string | null
    description: string | null
    image_url: string | null
    gst_rate: number
    /** what the guest pays for one, where extras carry the levy */
    levy_gross?: number
  }[]
}

/** One way to buy the stay: a rate plan with the meals in it, or, where the
 *  hotel shows no rate plans, room only or a meal plan. Totals are the
 *  server's quote - the page never prices anything itself. */
export interface Plan {
  non_refundable?: boolean
  /** Empty on the standard rate. */
  rate_plan?: string
  rate_plan_name?: string
  meal_plan: string
  amount_after_tax: number
  /** The total in two parts: the stay, and the tax and city levy in it. */
  before_taxes?: number
  taxes_and_fees?: number
  /** Before the promo code and any early or last-minute discount, only when
   *  one applies; `percent_off` is how much lower the total is. */
  list_amount?: number
  percent_off?: number
  advance_due?: number
  balance_at_hotel?: number
}

export interface StayResult extends StayFit {
  room_type: string
  rooms_left: number
  quote: {
    nights: number
    amount_after_tax: number
    discount: number
    cleaning_fee?: number
    pet_charge?: number
    totals?: { deposit_required?: number }
    stay_rules?: { non_refundable?: boolean }
    /** Server-computed from the property's payment policy - never derived here. */
    advance_due?: number
    balance_at_hotel?: number
  } | null
  plans?: Plan[]
}

/** What the guest picked: a room and one way to buy it. */
export interface Picked { room_type: string; meal_plan: string; rate_plan?: string }

export const planKey = (p: { meal_plan: string; rate_plan?: string }) => `${p.rate_plan || ""}|${p.meal_plan}`
export const samePlan = (a: { meal_plan: string; rate_plan?: string }, b: { meal_plan: string; rate_plan?: string }) => planKey(a) === planKey(b)

/** Plans for a row; an older server sends only the room-only quote. */
export function plansOf(r?: StayResult): Plan[] {
  if (!r?.quote) return []
  if (r.plans?.length) return r.plans
  return [{
    meal_plan: "",
    amount_after_tax: r.quote.amount_after_tax,
    advance_due: r.quote.advance_due,
    balance_at_hotel: r.quote.balance_at_hotel,
  }]
}

export const imagesOf = (media: { media_type: string; url: string; caption: string | null }[]) =>
  media.filter((m) => m.url && (!m.media_type || m.media_type === "Image"))

/** Which meals a rate includes, for the Breakfast / Lunch / Dinner line. Read
 *  from the standard plan codes and the hotel's own label; null when neither
 *  says, so the page never claims a meal the hotel did not name. */
export function mealsIn(plan?: { code: string; label: string } | null): { breakfast: boolean; lunch: boolean; dinner: boolean } | null {
  if (!plan) return { breakfast: false, lunch: false, dinner: false }
  const code = plan.code.trim().toUpperCase()
  const label = plan.label || ""
  if (["AP", "FB"].includes(code)) return { breakfast: true, lunch: true, dinner: true }
  const said = {
    breakfast: ["CP", "BB", "MAP", "HB"].includes(code) || /breakfast|إفطار|افطار|فطور/i.test(label),
    lunch: /lunch|غداء/i.test(label),
    dinner: /dinner|عشاء/i.test(label),
  }
  if (["EP", "RO"].includes(code)) return { breakfast: false, lunch: false, dinner: false }
  // half board says breakfast and one more meal: which one is in the label
  if (["MAP", "HB"].includes(code) && !said.lunch && !said.dinner) return null
  return said.breakfast || said.lunch || said.dinner ? said : null
}
