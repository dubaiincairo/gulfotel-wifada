import { useCallback, useSyncExternalStore } from "react"
import { LANGS, getLang, offeredLangs, type LangDef } from "./dir"
import { dictionariesLoaded, dictionaryFor } from "./locales"

export type Vars = Record<string, string | number>

/** Replace `{name}` placeholders in a template. Arabic (and others) can
 * reorder words by placing the same placeholders differently. */
function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : `{${k}}`,
  )
}

/** English name -> Arabic name of the hotel's own things: room types, rate
 * plans and the hotel itself (kamra.data_names). Loaded per signed-in user;
 * a name without an Arabic one simply isn't here. */
let hotelNames: Record<string, string> = {}
let hotelNamesVersion = 0
const NAMES_EVENT = "kamra:names"

export function setHotelNames(names: Record<string, string>) {
  hotelNames = names ?? {}
  hotelNamesVersion += 1
  window.dispatchEvent(new Event(NAMES_EVENT))
}

const subscribeNames = (onChange: () => void) => {
  window.addEventListener(NAMES_EVENT, onChange)
  return () => window.removeEventListener(NAMES_EVENT, onChange)
}

/** Re-render when the hotel's Arabic names arrive or change. */
export function useHotelNamesVersion() {
  return useSyncExternalStore(subscribeNames, () => hotelNamesVersion, () => 0)
}

/** A hotel record's name (room type, rate plan, hotel) in the screen's
 * language: the Arabic name on an Arabic screen when it has one. */
export function localName<T>(name: T): T {
  return typeof name === "string" && name ? (t(name) as T) : name
}

/** Exact dictionary lookup only; never infer a translation from runtime text.
 * A key may name its sense, "Open" vs "Open" (the button), when one
 * English word needs two translations; without a translation the sense
 * prefix is dropped. */
function translated(source: string, language: string): string {
  // the hotel's own names (room types, rate plans, the hotel) come first:
  // what staff typed beats any stock translation of the same word
  if (language === "ar" && Object.hasOwn(hotelNames, source)) return hotelNames[source]
  const dictionary = dictionaryFor(language)
  return Object.hasOwn(dictionary, source) ? dictionary[source] : source.replace(/^[a-z]+\|/, "")
}

/** Translate UI text; non-string React content and missing labels pass through. */
export function t(s: string, vars?: Vars): string
export function t<T>(s: T): T
export function t(s: unknown, vars?: Vars): unknown {
  if (typeof s !== "string") return s
  return interpolate(translated(s, getLang()), vars)
}

/** English plural form for a count: "one" or "other". Arabic and other
 * languages translate each English form; the count goes in as {n}. */
function pluralForm(n: number, one: string, other: string): string {
  return new Intl.PluralRules("en").select(n) === "one" ? one : other
}

/** Translate a counted phrase: the English singular form for 1, the
 * plural otherwise ("1 child", "2 children"); {n} is the count. */
export function tn(n: number, one: string, other: string, vars?: Vars): string {
  const out = t(pluralForm(n, one, other), { n, ...vars }) as string
  return getLang() === "ar" ? arabicCount(out, n) : out
}

// Arabic counts nouns three ways: 1 "ليلة واحدة", 2 the dual "ليلتان",
// 3-10 the plural "3 ليالٍ", 11+ the singular "11 ليلة". The dictionary
// holds the 3-10 plural; fix the other counts for the nouns we count.
// plural -> [dual, dual after a preposition, singular for 11+]
const AR_COUNTED: Record<string, [string, string, string]> = {
  "ليالٍ": ["ليلتان", "ليلتين", "ليلة"],
  "ليال": ["ليلتان", "ليلتين", "ليلة"],
  "ضيوف": ["ضيفان", "ضيفين", "ضيفًا"],
  "نزلاء": ["نزيلان", "نزيلين", "نزيلًا"],
  "غرف": ["غرفتان", "غرفتين", "غرفة"],
  "أيام": ["يومان", "يومين", "يومًا"],
  "أطفال": ["طفلان", "طفلين", "طفلًا"],
  "بالغين": ["بالغان", "بالغين", "بالغًا"],
  "حجوزات": ["حجزان", "حجزين", "حجزًا"],
  "ساعات": ["ساعتان", "ساعتين", "ساعة"],
  "دقائق": ["دقيقتان", "دقيقتين", "دقيقة"],
  "أشهر": ["شهران", "شهرين", "شهرًا"],
  "أسابيع": ["أسبوعان", "أسبوعين", "أسبوعًا"],
}
// singular -> feminine? for "واحد" / "واحدة"
const AR_ONE: Record<string, boolean> = {
  "ليلة": true, "غرفة": true, "ساعة": true, "دقيقة": true,
  "ضيف": false, "نزيل": false, "يوم": false, "طفل": false, "بالغ": false,
  "حجز": false, "شهر": false, "أسبوع": false,
}
const AR_DIGITS = "0123456789٠١٢٣٤٥٦٧٨٩"

function arabicCount(text: string, n: number): string {
  if (!Number.isInteger(n) || n < 1) return text
  const end = "(?=$|[\\s،,.·:)])"
  if (n === 1) {
    const one = Object.keys(AR_ONE).join("|")
    const say = (word: string) => `${word} ${AR_ONE[word] ? "واحدة" : "واحد"}`
    return text
      .replace(new RegExp(`(^|\\s)(ل|ب)?(${one}) (?:1|١)${end}`, "u"), (_m, pre, prep, word) => pre + (prep ?? "") + say(word))
      .replace(new RegExp(`(^|\\s)(?:1|١) (${one})${end}`, "u"), (_m, pre, word) => pre + say(word))
  }
  const words = Object.keys(AR_COUNTED).join("|")
  if (n === 2) {
    // "لـ 2 ليالٍ" -> "لليلتين"; "في 2 غرف" -> "في غرفتين"; "2 ضيوف" -> "ضيفان"
    return text.replace(
      new RegExp(`(^|\\s)(?:(لـ ?|ل|بـ ?|ب)|(في|من|إلى|حتى|لمدة|خلال|بعد|قبل) )?(?:2|٢) (${words})${end}`, "u"),
      (_m, pre, joined, word_prep, word) => {
        if (joined) return `${pre}${joined.trim().replace("ـ", "")}${AR_COUNTED[word][1]}`
        if (word_prep) return `${pre}${word_prep} ${AR_COUNTED[word][1]}`
        return `${pre}${AR_COUNTED[word][0]}`
      })
  }
  const r = n % 100
  if (n > 10 && !(r >= 3 && r <= 10)) {
    return text.replace(new RegExp(`([${AR_DIGITS},٬]+) (${words})${end}`, "u"),
      (_m, digits, word) => `${digits} ${AR_COUNTED[word][2]}`)
  }
  return text
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("kamra:lang", onChange)
  return () => window.removeEventListener("kamra:lang", onChange)
}

/** Re-render when a dictionary arrives. The language code alone is not enough:
 * a guest page turns to Arabic before the Arabic words are here, and a screen
 * drawn in between would see no change of code and stay in English. */
function useDictionaries() {
  return useSyncExternalStore(subscribe, dictionariesLoaded, () => 1)
}

/** Subscribe presentation components to the same language as t()/tn(). */
export function useUILanguage() {
  useDictionaries()
  return useSyncExternalStore(subscribe, getLang, () => "en")
}

/** Languages Settings has switched on. Re-renders when an admin changes them. */
export function useOfferedLanguages(): LangDef[] {
  return useSyncExternalStore(subscribe, offeredLangs, () => LANGS)
}

/** Translate month/weekday names while retaining the existing EN/AR date formats. */
export function uiDateLocale(locales?: string | string[]) {
  const language = getLang()
  // Arabic screens name days and months in Arabic ("السبت 5 ديسمبر"), on the
  // Gregorian calendar with Western digits like the rest of the app's
  // figures; a bare "ar-SA" would switch to the Hijri calendar.
  if (language === "ar") return "ar-SA-u-ca-gregory-nu-latn"
  if (language !== "en") return language
  // a country pack's number locale (th-TH) would print Thai month names and
  // the Buddhist year on an English screen
  if (language === "en" && typeof locales === "string" && !locales.startsWith("en")) return "en-GB"
  return locales
}

/** Subscribe to the language and return its translators. */
export function useT() {
  const lang = useUILanguage()
  const names = useHotelNamesVersion()
  const words = useDictionaries()
  const t = useCallback(
    (s: string, vars?: Vars) => {
      return interpolate(translated(s, lang), vars)
    },
    // names, words: a new hotel name list or dictionary means new answers
    [lang, names, words],
  )
  const tnBound = useCallback(
    (n: number, one: string, other: string, vars?: Vars) => {
      const out = t(pluralForm(n, one, other), { n, ...vars })
      return lang === "ar" ? arabicCount(out, n) : out
    },
    [t, lang],
  )
  return { lang, t, tn: tnBound }
}

/** The language code the server knows. Frappe ships Simplified Chinese as
 * "zh" (its translation catalogue is `kamra/translations/zh.csv`), while the
 * UI and Intl use "zh-CN". Report, statement, WhatsApp and printed pages pass
 * this through `_(text, lang=...)`, so send the server's code or the lookup
 * misses and the page comes back in English. */
export function serverLang(code: string = getLang()): string {
  return code === "zh-CN" ? "zh" : code
}
