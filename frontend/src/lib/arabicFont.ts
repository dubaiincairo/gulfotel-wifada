/** Gulfotel: IBM Plex Sans Arabic for pages Wifada writes itself (receipts,
 * stay info, QR sheets, reports). The screens get it from index.css. These
 * pages open in their own window or iframe, so the addresses are absolute.
 * SIL OFL 1.1, see assets/fonts/OFL-ibm-plex-sans-arabic.txt. */
import medium from "../assets/fonts/plex-arabic-500.woff2"
import regular from "../assets/fonts/plex-arabic-400.woff2"
import bold from "../assets/fonts/plex-arabic-700.woff2"

/** Arabic letters only: Latin letters and figures keep the page's own font. */
export const ARABIC_RANGE = "U+0600-06FF, U+0750-077F, U+0870-08FF, U+200C-200E, U+FB50-FDFF, U+FE70-FEFC"

const FAMILY = "IBM Plex Sans Arabic"

/** The @font-face rules; `body` is the weight that normal text gets. */
export function arabicFontCss(body: 400 | 500 = 400): string {
  const at = (url: string) => (typeof window === "undefined" ? url : new URL(url, window.location.href).href)
  const face = (weight: string, url: string) =>
    `@font-face{font-family:"${FAMILY}";font-style:normal;font-weight:${weight};` +
    `src:url("${at(url)}") format("woff2");unicode-range:${ARABIC_RANGE}}`
  return face("100 599", body === 500 ? medium : regular) + face("600 900", bold)
}

/** The same page with the Arabic font first in line for its text. */
export function withArabicFont(html: string): string {
  const style = `<style>${arabicFontCss()}body{font-family:"Saudi Riyal","${FAMILY}",system-ui,sans-serif}</style>`
  return html.includes("</head>") ? html.replace("</head>", () => `${style}</head>`) : style + html
}

/** Print once the Arabic font is there; a slow or missing font never blocks printing. */
export function printWithFont(w: Window) {
  const fonts = w.document.fonts
  const ready = Promise.all([400, 700].map((n) => fonts.load(`${n} 14px "${FAMILY}"`, "\u0627"))).catch(() => [])
  void Promise.race([ready, new Promise((done) => setTimeout(done, 1500))]).then(() => w.print())
}
