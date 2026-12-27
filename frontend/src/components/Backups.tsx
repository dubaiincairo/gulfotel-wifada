import { useCallback, useEffect, useState } from "react"
import { DatabaseBackup } from "lucide-react"
import { call } from "../lib/api"
import { serverError } from "../lib/resource"
import { useT, t as translate } from "../lib/i18n"
import { Button } from "./ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card"

type Backup = { name: string; taken_on: string; size_mb: number; with_files: boolean }
type BackupList =
  | { cloud: true; backups: [] }
  | {
      cloud: false
      backups: Backup[]
      can_back_up: boolean
      kept_hours: number
    }

/** The backups on this server. Wifada: Gulfotel goes back to one for the hotel, so no
 *  server command is shown here. */
export function Backups() {
  const { t } = useT()
  const [data, setData] = useState<BackupList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await call<BackupList>("kamra.health.list_site_backups"))
      setError(null)
    } catch (e) {
      setError(serverError(e))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const backUp = async () => {
    setBusy(true)
    try {
      await call("kamra.health.take_site_backup", { with_files: 1 })
      await load()
    } catch (e) {
      setError(serverError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle>{t("Backups")}</CardTitle>
        {data && !data.cloud && data.can_back_up && (
          <Button variant="outline" disabled={busy} onClick={() => void backUp()}>
            <DatabaseBackup className="size-4" aria-hidden />
            {busy ? t("Backing up…") : t("Back up now")}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm text-zinc-600">
        {error && <p className="text-rose-800">{translate(error)}</p>}
        {data?.cloud && <p>{t("To go back to an earlier day, contact Gulfotel support.")}</p>}
        {data && !data.cloud && (
          <>
            {data.backups.length === 0 ? (
              <p>{t("No backups on this server yet.")}</p>
            ) : (
              <ul className="max-h-72 divide-y divide-zinc-100 overflow-y-auto" tabIndex={0} aria-label={t("Backups")}>
                {data.backups.map((b) => (
                  <li key={b.name} className="flex items-center gap-3 py-2">
                    <span className="flex-1 font-medium text-zinc-800">{b.taken_on}</span>
                    <span className="text-xs text-zinc-500">
                      {b.size_mb} MB · {b.with_files ? t("with files") : t("database only")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p>{t("To go back to an earlier day, contact Gulfotel support.")}</p>
            <p className="text-xs text-zinc-500">
              {t("Older backups are deleted from this server when a new one is taken. Hours kept:")} {data.kept_hours}.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
