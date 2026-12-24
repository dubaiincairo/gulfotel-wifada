"""Turns a copy of frontend/ into the preview: writes the settings pages from
kamra/settings.py as sample data and leaves out the screens the preview does not show.
Usage: prepare.py <repo root> <copy of frontend>"""
import __future__, json, re, sys, types
from pathlib import Path

root, app = Path(sys.argv[1]), Path(sys.argv[2])

# kamra/settings.py only needs Frappe when it reads values; the list of settings does not.
frappe = types.ModuleType("frappe")
frappe._ = lambda s, *a: s
frappe.whitelist = lambda *a, **k: (lambda fn: fn)
authz = types.ModuleType("kamra.authz")
authz.ADMIN, authz.assert_property_access = ("System Manager",), lambda p: None
authz.require_perm = lambda *a, **k: (lambda fn: fn)
settings = types.ModuleType("kamra.settings")
sys.modules.update({"frappe": frappe, "kamra": types.ModuleType("kamra"),
                    "kamra.authz": authz, "kamra.settings": settings})
code = compile((root / "kamra/settings.py").read_text("utf-8"), "settings.py", "exec",
               flags=__future__.annotations.compiler_flag)
exec(code, settings.__dict__)
settings.PROPERTY_DEFAULTS = {}

SAMPLE = {"property_name": "فندق تجريبي", "city": "الرياض", "country": "Saudi Arabia",
          "currency": "SAR", "timezone": "Asia/Riyadh",
          "gst_rate_low": 15, "gst_rate_high": 15}
modules = []
for m in settings.MODULES:
    values = {s.key: s.default for sec in m.sections for s in sec.settings}
    values.update({k: v for k, v in SAMPLE.items() if k in values})
    modules.append({
        "id": m.id, "title": m.title, "description": m.description, "group": m.group,
        "toggle": m.toggle, "enabled": True, "editors": list(m.editors), "can_edit": True,
        "related": [{"label": a, "to": b} for a, b in m.related],
        "sections": [{"id": s.id, "title": s.title, "description": s.description,
                      "settings": [settings._spec_json(x) for x in s.settings]} for s in m.sections],
        "values": values})
(app / "src/schema.json").write_text(json.dumps(
    {"modules": modules, "enabled_modules": [m["id"] for m in modules],
     "is_admin": True, "is_it_admin": True}, ensure_ascii=False), "utf-8")


def edit(name, change):
    f = app / "src" / name
    before = f.read_text("utf-8")
    after = change(before)
    if after == before:
        sys.exit(f"preview: nothing changed in {name}; its code moved, update prepare.py")
    f.write_text(after, "utf-8")


KEEP = {"Settings", "ConfiguredScreen"}
edit("App.tsx", lambda s: re.sub(
    r"const (\w+) = lazy\(\(\) =>\s*import\([^)]*\)(?:\.then\(\(m\) => \(\{ default: m\.\w+ \}\)\))?,?\s*\)",
    lambda m: m[0] if m[1] in KEEP else f"const {m[1]}: any = Notice",
    s.replace('import AppShell', 'import Notice from "./notice"\nimport AppShell', 1)))
edit("lib/locales.ts", lambda s: s.replace("locales/*.json\")", "locales/ar.json\")")
     .replace("gulfotel/*.json\")", "gulfotel/ar.json\")"))
# no server, so no live updates
edit("lib/realtime.ts", lambda s: re.sub(
    r"(export function subscribeRealtime\([^{]*?\{\}\): \(\) => void \{)", r"\1\n  if (Date.now() > 0) return () => undefined", s))
