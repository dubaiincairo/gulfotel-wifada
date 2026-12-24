// Preview only: answers the app's server calls with made-up data. Nothing is sent anywhere.
import schema from "./schema.json"
const P = "فندق تجريبي"
const rows: Record<string, any[]> = {
  "Property": [{ name: P, property_name: P }],
  "Venue": [{ name: "V1", venue_name: "القاعة الكبرى", venue_code: "H1", venue_type: "Banquet Hall", capacity: 300, min_capacity: 80, area_sqft: 4500, base_price: 12000, hourly_rate: 1800, min_hours: 4, gst_rate: 15, rates_include_tax: 1, property: P },
    { name: "V2", venue_name: "قاعة الاجتماعات", venue_code: "M1", venue_type: "Board Room", capacity: 20, min_capacity: 5, area_sqft: 600, base_price: 1500, hourly_rate: 250, min_hours: 2, gst_rate: 15, rates_include_tax: 1, property: P }],
  "POS Outlet": [{ name: "O1", outlet_name: "المطعم الرئيسي", outlet_name_ar: "المطعم الرئيسي", outlet_type: "Restaurant", gst_rate: 15, prices_include_tax: 1, levy_percent: 10, levy_taxable: 1, prices_include_levy: 1, kot_mode: "Use F&B setting", property: P },
    { name: "O2", outlet_name: "خدمة الغرف", outlet_name_ar: "خدمة الغرف", outlet_type: "Room Service", gst_rate: 15, prices_include_tax: 1, levy_percent: 0, levy_taxable: 1, prices_include_levy: 1, kot_mode: "Use F&B setting", property: P }],
}
const m: Record<string, any> = {
  "kamra.api.whoami": { user: "demo", full_name: "مستخدم تجريبي", roles: ["System Manager", "Hotel Admin"], can: null },
  "kamra.api.my_properties": [{ name: P, property_name: P, city: "الرياض" }],
  "kamra.api.enabled_modules": (schema as any).enabled_modules,
  "kamra.settings.settings_schema": schema,
  "kamra.api.property_locale": { currency_symbol: "SAR ", locale: "en-SA", currency: "SAR", tax_label: "VAT", tax_id_label: "VAT No.", tax_rates: [0, 15], integrations: {}, fnb_tax_rate: 15, fnb_charge_words: [], sells_alcohol: false, levy_choice: null },
  "kamra.public_api.site_info": { demo_mode: false, version: "" },
  "kamra.data_names.arabic_names": {},
  "kamra.languages.enabled_ui_languages": { enabled: ["en", "ar"] },
  "kamra.api.csrf_token": "x",
  "kamra.settings.menu_masters": { allergens: [], prep_stations: [], courses: [], categories: [] },
  "kamra.pos.outlet_waiters": { waiters: [], can_edit: true },
  "kamra.api.localization_countries": [{ country: "Saudi Arabia" }],
}
const seen: string[] = ((window as any).unmocked = [])
const real = window.fetch.bind(window)
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } })
const refuse = () => json({ _server_messages: JSON.stringify([JSON.stringify({ message: "هذه معاينة فقط، ولا يُحفظ أي تغيير." })]) }, 417)
window.fetch = async (input: any, init?: any) => {
  const u = String(input?.url ?? input)
  const i = u.indexOf("/api/")
  if (i < 0) return real(input, init)
  const path = decodeURIComponent(u.slice(i + 5).split("?")[0])
  if (path.startsWith("resource/")) {
    if (init?.method && init.method !== "GET") return refuse()
    const [, dt, name] = path.split("/")
    const list = rows[dt] ?? (seen.push(path), [])
    return json({ data: name ? list.find((r) => r.name === name) : list })
  }
  const k = path.replace("method/", "")
  if (k in m) return json({ message: m[k] })
  if (/\.(save|set|add|delete|remove|update|create|mark|clear)_/.test(k)) return refuse()
  seen.push(k)
  return json({ message: [] })
}
