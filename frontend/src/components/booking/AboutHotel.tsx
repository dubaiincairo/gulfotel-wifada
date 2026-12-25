import { Check, ChevronDown, ExternalLink, MapPin, Phone, Star } from "lucide-react"
import { localName, t as translate, useT } from "../../lib/i18n"
import { petChargeBasis } from "../../lib/pets"
import { formatPhoneDisplay, formatPhoneTel } from "../../lib/phone"
import { Popup } from "./Popup"
import { money, type Photo, type Showcase } from "./shared"

const link = "inline-flex items-center gap-1.5 text-zinc-700 underline-offset-4 hover:underline"

/** Photos, contact, policies, map and questions: everything about the hotel
 *  that is not a room or a price, one tap away from the rooms. */
export default function AboutHotel({ data, photos, place, onPhotos, onClose }: {
  data: Showcase
  photos: Photo[]
  place: string
  onPhotos: (start: number) => void
  onClose: () => void
}) {
  const { t, tn } = useT()
  const p = data.property
  const isStr = p.property_kind === "Short Term Rental"
  const locations = data.locations?.length
    ? data.locations
    : [{ name: p.property_name, slug: null, address: p.address_line, google_maps_url: null,
         latitude: p.latitude, longitude: p.longitude, room_types: [] }]
  const facts: [string, string][] = [
    [t("Check-in"), t("From {time}", { time: p.checkin_time?.slice(0, 5) })],
    [t("Check-out"), t("By {time}", { time: p.checkout_time?.slice(0, 5) })],
    ...((p.minimum_nights || 1) > 1 ? [[t("Minimum stay"), tn(p.minimum_nights, "{n} night", "{n} nights")] as [string, string]] : []),
    ...((p.cleaning_fee || 0) > 0 ? [[t("Cleaning fee"), t("{amount} (one-time)", { amount: money(p.cleaning_fee) })] as [string, string]] : []),
    ...((p.security_deposit_amount || 0) > 0 ? [[t("Security deposit"), t("{amount} (refundable)", { amount: money(p.security_deposit_amount) })] as [string, string]] : []),
    [t("Cancellation"),
      p.non_refundable_rates === "all" ? t("Non-refundable: the full stay is charged if you cancel or don't arrive")
      : ((p.free_cancel_days || 0) > 0
        ? tn(p.free_cancel_days, "Free cancellation up to {n} day before arrival", "Free cancellation up to {n} days before arrival")
        : t("According to the property policy")) +
      (p.cancellation_fee && p.cancellation_fee !== "None" ? `, ${t("fee: {amount}", { amount: translate(p.cancellation_fee) })}` : "") +
      (p.non_refundable_rates ? `. ${t("Non-refundable rates: the full stay is charged if you cancel or don't arrive")}` : "")],
    ...(p.pets_allowed && (p.pet_charge || 0) > 0 ? [[t("Pet charge"), `${money(p.pet_charge || 0)} ${petChargeBasis(p.pet_charge_basis, t)}`] as [string, string]] : []),
  ]
  const policies = ([
    [t("House Rules"), p.house_rules],
    [t("Pets Policy"), p.pets_policy],
    [t("Children & Extra Beds"), p.children_policy],
    [t("Extra Bed Policy"), p.extra_bed_policy],
  ] as const).filter(([, v]) => v)

  return (
    <Popup title={localName(p.property_name)} onClose={onClose} size="lg">
      {photos.length > 0 && (
        <div className="mb-5 grid grid-cols-4 gap-2">
          {photos.slice(0, photos.length >= 5 ? 5 : 1).map((ph, i) => (
            <button key={ph.url} type="button" onClick={() => onPhotos(i)}
              aria-label={t("Open photo {n} of {name}", { n: i + 1, name: localName(p.property_name) })}
              className={"relative overflow-hidden rounded-xl bg-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 " +
                (i === 0 ? "col-span-4 aspect-[21/9]" : "aspect-[4/3]")}>
              <img src={ph.url} alt="" className="size-full object-cover" loading="lazy" />
              {i === 0 && photos.length > 1 && (
                <span className="absolute bottom-2 end-2 rounded-full bg-black/65 px-3 py-1.5 text-xs font-semibold text-[#fff]">{t("See all {n} photos", { n: photos.length })}</span>
              )}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-zinc-700">
        {p.star_category && <span className="inline-flex items-center gap-1 font-medium"><Star className="size-4 fill-amber-400 text-amber-400" aria-hidden />{translate(p.star_category)}</span>}
        {place && <span className="inline-flex items-center gap-1.5"><MapPin className="size-4" aria-hidden />{place}</span>}
        {p.phone && <a className={link} href={`tel:${formatPhoneTel(p.phone, p.country)}`}><Phone className="size-4" aria-hidden /><bdi dir="ltr">{formatPhoneDisplay(p.phone, p.country)}</bdi></a>}
        {p.google_reviews_url && <a className={link} href={p.google_reviews_url} target="_blank" rel="noreferrer">{t("Google Reviews")}<ExternalLink className="size-3.5" aria-hidden /></a>}
        {p.tripadvisor_url && <a className={link} href={p.tripadvisor_url} target="_blank" rel="noreferrer">{t("TripAdvisor")}<ExternalLink className="size-3.5" aria-hidden /></a>}
      </div>
      {p.description && <p className="mt-4 max-w-3xl whitespace-pre-line text-[15px] leading-relaxed text-zinc-700">{p.description}</p>}
      {p.permit_id && <p className="mt-2 text-xs text-zinc-500">{t("Permit / registration ID")}: {p.permit_id}</p>}
      {p.amenities.length > 0 && (
        <ul className="mt-5 flex flex-wrap gap-2" aria-label={t("Amenities")}>
          {p.amenities.map((a) => (
            <li key={a} className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1 text-sm text-zinc-700"><Check className="size-3.5 text-brand-600" aria-hidden />{translate(a)}</li>
          ))}
        </ul>
      )}
      <div className="mt-8 grid gap-8 md:grid-cols-2">
        <section>
          <h3 className="text-lg font-semibold text-zinc-900">{isStr ? t("Stay policies") : t("Hotel Policies & Rules")}</h3>
          <dl className="mt-2 divide-y divide-zinc-200 text-sm">
            {facts.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-6 py-3"><dt className="text-zinc-600">{label}</dt><dd className="text-end font-medium text-zinc-900">{value}</dd></div>
            ))}
            {policies.map(([label, value]) => (
              <div key={label} className="py-3"><dt className="font-medium text-zinc-900">{label}</dt><dd className="mt-1 whitespace-pre-line text-zinc-600">{value}</dd></div>
            ))}
          </dl>
        </section>
        <section>
          <h3 className="text-lg font-semibold text-zinc-900">{locations.length > 1 ? t("Our Locations") : t("Location & Directions")}</h3>
          <div className="mt-3 space-y-6">
            {locations.map((loc, i) => (
              <div key={loc.name + i} className="space-y-3">
                {locations.length > 1 && <p className="font-semibold text-zinc-900">{localName(loc.name)}</p>}
                {!!loc.latitude && !!loc.longitude && (
                  <iframe title={t("{name} map", { name: loc.name })} width="100%" height="220" loading="lazy" className="rounded-xl border border-zinc-200"
                    src={`https://maps.google.com/maps?q=${loc.latitude},${loc.longitude}&t=&z=15&ie=UTF8&iwloc=&output=embed`} />
                )}
                <p className="flex items-start gap-2 text-sm text-zinc-800"><MapPin className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />{loc.address || place}</p>
                {loc.google_maps_url && (
                  <a href={loc.google_maps_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-ink hover:underline">{t("Open in Google Maps")}<ExternalLink className="size-3.5" aria-hidden /></a>
                )}
                {locations.length > 1 && loc.room_types.length > 0 && (
                  <p className="text-xs text-zinc-500">{t("Rooms here:")} {loc.room_types.map((rt) => localName(data.room_types.find((r) => r.name === rt)?.room_type_name || rt)).join(", ")}</p>
                )}
              </div>
            ))}
            {locations.length <= 1 && p.driving_directions && (
              <div className="text-sm"><p className="font-medium text-zinc-900">{t("Driving Directions")}</p><p className="mt-1 whitespace-pre-line leading-relaxed text-zinc-600">{p.driving_directions}</p></div>
            )}
          </div>
        </section>
      </div>
      {p.faqs?.length > 0 && (
        <section className="mt-8">
          <h3 className="text-lg font-semibold text-zinc-900">{t("Frequently Asked Questions")}</h3>
          <div className="mt-2 divide-y divide-zinc-200">
            {p.faqs.map((faq, i) => (
              <details key={i} className="group py-3.5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-zinc-900 [&::-webkit-details-marker]:hidden">{faq.question}<ChevronDown className="size-4 shrink-0 transition group-open:rotate-180" aria-hidden /></summary>
                <p className="mt-2 text-sm leading-relaxed text-zinc-600">{faq.answer}</p>
              </details>
            ))}
          </div>
        </section>
      )}
    </Popup>
  )
}
