import { Plus, X } from "lucide-react"
import { useT } from "../../lib/i18n"
import ChildAges, { sizeAges, type ChildAge } from "../ChildAges"
import { Stepper } from "./Popup"

export interface RoomParty {
  adults: number
  children: number
  child_ages?: ChildAge[]
}

const selectCls = "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base focus:outline-2 focus:outline-offset-1 focus:outline-brand-600"

/** Who sleeps in which room. */
export function GuestPicker({ parties, onParty, onAges, onAdd, onRemove, roomsNeeded, pets, maxAdults = 10, maxChildren = 10 }: {
  parties: RoomParty[]
  onParty: (room: number, adults: number, children: number) => void
  onAges: (room: number, ages: ChildAge[]) => void
  /** Left out where the page books one room only. */
  onAdd?: () => void
  onRemove?: (room: number) => void
  roomsNeeded: number
  maxAdults?: number
  maxChildren?: number
  pets?: { value: number; note: string; onChange: (n: number) => void }
}) {
  const { t } = useT()
  const line = "flex items-center justify-between gap-4"
  return (
    <div className="space-y-4">
      {parties.map((party, i) => (
        <fieldset key={i} className={"space-y-3 " + (i > 0 ? "border-t border-zinc-200 pt-4" : "")}>
          <legend className="sr-only">{t("Room {n}", { n: i + 1 })}</legend>
          {parties.length > 1 && (
            <div className={line}>
              <p className="font-semibold text-zinc-900">{t("Room {n}", { n: i + 1 })}</p>
              <button type="button" onClick={() => onRemove?.(i)}
                className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-rose-700 hover:underline">
                <X className="size-4" aria-hidden />{t("Remove this room")}
              </button>
            </div>
          )}
          <div className={line}>
            <span className="text-sm text-zinc-700">{t("Adults")}</span>
            <Stepper label={t("Adults")} value={party.adults} min={1} max={maxAdults} onChange={(n) => onParty(i, n, party.children)} />
          </div>
          <div className={line}>
            <span className="text-sm text-zinc-700">{t("Children")}</span>
            <Stepper label={t("Children")} value={party.children} min={0} max={maxChildren} onChange={(n) => onParty(i, party.adults, n)} />
          </div>
          {party.adults < 1 && (
            <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs font-medium text-amber-700">{t("Each room must have at least 1 adult.")}</p>
          )}
          <ChildAges ages={sizeAges(party.child_ages || [], party.children)} onChange={(ages) => onAges(i, ages)} selectCls={selectCls} />
        </fieldset>
      ))}
      {pets && (
        <div className={"border-t border-zinc-200 pt-4 " + line}>
          <span className="text-sm text-zinc-700">{t("Pets")}{pets.note && <span className="block text-xs text-zinc-500">{pets.note}</span>}</span>
          <Stepper label={t("Pets")} value={pets.value} min={0} max={10} onChange={pets.onChange} />
        </div>
      )}
      {roomsNeeded > parties.length && (
        <p className="rounded-lg bg-amber-50 p-2.5 text-xs font-medium text-amber-700">{t("For this group, at least {n} rooms are required", { n: roomsNeeded })}</p>
      )}
      {onAdd && parties.length < 10 && (
        <button type="button" onClick={onAdd}
          className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 text-sm font-semibold text-brand-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-600">
          <Plus className="size-4" aria-hidden />{t("Add room")}
        </button>
      )}
    </div>
  )
}
