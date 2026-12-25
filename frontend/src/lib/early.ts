/** Guest pages ask for the hotel while the page's code is still loading.
 *  main.tsx calls startGuestPage(); the screen's own callGuest then finds the
 *  answer already on its way (takeEarly) instead of asking a second time. */

type Send = (method: string, params: Record<string, unknown>) => Promise<unknown>

const screens = {
  book: () => import("../screens/PublicBooking"),
  stay: () => import("../screens/PublicListing"),
  checkin: () => import("../screens/PublicCheckin"),
}
type Page = keyof typeof screens
type Screen = Awaited<ReturnType<(typeof screens)[Page]>>
const loaded: Partial<Record<Page, Screen>> = {}

/** For React.lazy: a screen that is already here is handed over at once.
 *  React would otherwise draw "Loading…" first and keep it for 300 ms. */
export function guestScreen(page: Page): Promise<Screen> {
  const here = loaded[page]
  return here
    ? ({ then: (use: (s: Screen) => void) => use(here) } as unknown as Promise<Screen>)
    : screens[page]()
}

const waiting = new Map<string, Promise<unknown>>()
const keyOf = (method: string, params: Record<string, unknown>) => `${method} ${JSON.stringify(params)}`

function ask(send: Send, method: string, params: Record<string, unknown>) {
  const answer = send(method, params)
  answer.catch(() => undefined) // the screen that takes it shows the error
  waiting.set(keyOf(method, params), answer)
  return answer
}

/** The answer to this exact question, once: a later call asks again. */
export function takeEarly(method: string, params: Record<string, unknown>) {
  const key = keyOf(method, params)
  const answer = waiting.get(key)
  waiting.delete(key)
  return answer
}

/** Resolves when the screen's code is here (or failed: the router then retries
 *  and shows its own error). Any other address resolves at once. */
export async function startGuestPage(path: string, search: string, send: Send) {
  const [page, first] = path.split("/").filter(Boolean)
  if (page !== "book" && page !== "stay" && page !== "checkin") return
  const code = screens[page]().then((s) => { loaded[page] = s }, () => undefined)
  if (page === "book") {
    // "/book/<hotel>" names a hotel; "/book/2027-03-26/…" is a stay
    const inPath = first && !/^\d{4}-\d{2}-\d{2}$/.test(first) ? decodeURIComponent(first) : null
    const slug = new URLSearchParams(search).get("property") || inPath
    void ask(send, "kamra.public_api.catalog_index", slug ? { property_slug: slug } : {})
      .then((r) => {
        const idx = r as { mode?: string; property?: string }
        if (idx.property && idx.mode !== "single_listing" && idx.mode !== "properties")
          void ask(send, "kamra.public_api.showcase", { property: idx.property })
      })
      .catch(() => undefined)
  } else if (page === "stay" && first) {
    void ask(send, "kamra.public_api.resolve_slug", { slug: decodeURIComponent(first) })
  }
  await code
}
