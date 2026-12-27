import { useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { LogOut } from "lucide-react"

import { LanguageToggle } from "./AppShell"
import ErrorBoundary from "./components/ErrorBoundary"
import { Avatar } from "./components/ui/avatar"
import { getCurrentProperty, myProperties, setCurrentProperty, type PropertyRow } from "./lib/api"
import { asset } from "./lib/asset"
import { useAuth } from "./lib/auth"
import { localName, useT } from "./lib/i18n"
import Tickets from "./screens/Tickets"

/** Jaras (جَرَس) for a person who has it without Wifada: the tickets screen
 *  under its own name, with no menu into the rest. The server holds the same
 *  line (kamra/gulfotel_access.py), so this shell calls only what it allows. */
export default function JarasShell() {
  const { user, signOut } = useAuth()
  const { t, lang } = useT()
  const location = useLocation()
  const navigate = useNavigate()
  const [properties, setProperties] = useState<PropertyRow[] | null>(null)
  const [property, setProperty] = useState(getCurrentProperty())

  useEffect(() => {
    document.title = t("Jaras")
  }, [t, lang])

  useEffect(() => {
    if (location.pathname !== "/tickets") navigate("/tickets", { replace: true })
  }, [location.pathname, navigate])

  useEffect(() => {
    myProperties()
      .then((rows) => {
        if (rows.length && !rows.some((p) => p.name === getCurrentProperty())) {
          setCurrentProperty(rows[0].name)
          setProperty(rows[0].name)
        }
        setProperties(rows)
      })
      .catch(() => setProperties([]))
  }, [])

  const logo = lang === "ar" ? "jaras-ar" : "jaras-en"
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 flex min-w-0 items-center gap-2 border-b border-zinc-200 bg-white/90 px-3 py-2.5 backdrop-blur sm:gap-3 sm:px-4 print:hidden">
        <img src={asset(`${logo}.svg`)} alt={t("Jaras")} className="h-8 w-auto shrink-0 dark:hidden" />
        <img src={asset(`${logo}-dark.svg`)} alt={t("Jaras")} className="hidden h-8 w-auto shrink-0 dark:block" />
        {properties && properties.length > 1 ? (
          <select
            className="min-w-0 max-w-[40vw] truncate rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-sm font-medium focus:outline-2 focus:outline-brand-600 lg:max-w-xs"
            value={property}
            onChange={(e) => {
              setCurrentProperty(e.target.value)
              setProperty(e.target.value)
            }}
            aria-label={t("Property")}
          >
            {properties.map((p) => (
              <option key={p.name} value={p.name}>
                {localName(p.property_name)}
                {p.city ? ` · ${p.city}` : ""}
              </option>
            ))}
          </select>
        ) : (
          <span className="min-w-0 truncate text-sm font-medium text-zinc-600">
            {localName(properties?.[0]?.property_name ?? "")}
          </span>
        )}
        <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-3">
          <LanguageToggle />
          {user ? <Avatar name={user} className="size-7 text-[10px]" /> : null}
          <button
            type="button"
            onClick={signOut}
            aria-label={t("Sign out")}
            title={t("Sign out")}
            className="grid size-9 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
          >
            <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
          </button>
        </div>
      </header>
      <main key={property} className="w-full max-w-none flex-1 px-4 pb-24 pt-6 lg:px-6">
        <ErrorBoundary>
          {properties === null ? null : properties.length ? (
            <Tickets />
          ) : (
            <p className="py-16 text-center text-sm text-zinc-500">
              {t("No hotel is set up here yet. Ask the hotel's manager.")}
            </p>
          )}
        </ErrorBoundary>
      </main>
    </div>
  )
}
