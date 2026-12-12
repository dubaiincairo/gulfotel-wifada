import { asset } from "../lib/asset"
import { useT } from "../lib/i18n"
import { cn } from "../lib/utils"

/**
 * The Gulfotel wordmark in the screen's language: Arabic screens show the Arabic logo,
 * every other language the English one. Each has a light and a dark version; the dark
 * one shows only under the dark theme.
 */
export function BrandWordmark({
  className,
  alt = "Gulfotel",
  forceLight = false,
}: {
  /** Height classes; the Arabic logo is taller (its marks sit above and below the line). */
  className?: string
  alt?: string
  /** Pages that always paint light (sign-in) show the light version only. */
  forceLight?: boolean
}) {
  const { t, lang } = useT()
  const v = (lang || "").toLowerCase().startsWith("ar") ? "ar" : "en"
  const label = t(alt)
  const light = asset(`gulfotel-wordmark-${v}.svg`)
  if (forceLight) {
    return <img src={light} alt={label} className={cn("block w-auto", className)} />
  }
  return (
    <>
      <img src={light} alt={label} className={cn("block w-auto dark:hidden", className)} />
      <img
        src={asset(`gulfotel-wordmark-${v}-dark.svg`)}
        alt={label}
        className={cn("hidden w-auto dark:block", className)}
      />
    </>
  )
}
