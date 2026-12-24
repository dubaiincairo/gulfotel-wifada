import { Link } from "react-router-dom"
import { PAGES } from "./pages"

/** Shown for every screen the preview does not hold. */
export default function Notice() {
  return (
    <div className="pvnotice mx-auto max-w-md px-4 py-16 text-center" role="status">
      <h2 className="text-lg font-semibold text-zinc-900">هذه الصفحة ليست ضمن المعاينة</h2>
      <p className="mt-2 text-sm text-zinc-600">
        تعرض المعاينة الشاشات التي تغيّرت فقط، ببيانات تجريبية. لم يتغيّر شيء في هذه الصفحة، وهي تعمل كالمعتاد في وِفادة.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {PAGES.map((p) => (
          <Link key={p.to} to={p.to} className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50">{p.ar}</Link>
        ))}
      </div>
    </div>
  )
}
