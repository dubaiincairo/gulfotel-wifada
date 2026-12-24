#!/usr/bin/env python3
"""
Wifada (وِفادة) rebrand for Kamra PMS — Gulfotel's hotel PMS, based on Kamra PMS (Apache-2.0).

Run from the repository root after every sync with upstream Kamra:

    python3 gulfotel/rebrand.py

It is idempotent (running it twice changes nothing the second time). What it does:

* Visible text in the staff/guest app (screens, translation catalog, all locales,
  index.html, manifest): "Kamra" -> "Wifada", Arabic "كامرا" -> "وِفادة".
  Kamra's own paid cloud services keep neutral names ("Verify", "Connect",
  "Enterprise") so we never present them as ours.
* Things that are data, not text, are left alone so nothing breaks: DocType and
  Role names sent to the server, X-Kamra-* webhook headers, Python module paths,
  demo logins.
* The app address moves from /kamra to /pms in the front end (the server keeps
  /kamra internally; the Gulfotel proxy maps /pms -> /kamra and redirects old links).
* Logos and icons -> Gulfotel mark; brand colour scale -> Gulfotel cobalt.
* Desk/app-launcher title -> Wifada.

Licence: Kamra's LICENSE/NOTICE files are kept untouched, and the About credit
"based on Kamra PMS" stays in gulfotel/README.md, as Kamra's TRADEMARK.md asks.
"""
from __future__ import annotations

import json
import pathlib
import re
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "gulfotel" / "assets"

# Server-side names the front end sends or compares as data. Never renamed.
PROTECTED_LITERALS = [
    "Kamra App",
    "Kamra Connect Settings",
    "Kamra Custom Report",
    "Kamra Notification Read",
    "Kamra Notification",
    "Kamra Service Account",
]
# A line that handles roles/doctypes/permissions keeps "Kamra Agent" (it is a Role name there).
DATA_LINE = re.compile(r"\broles?\b|ROLES|doctype|\.role\b|has_role|perm:")
SHOWN_LINE = re.compile(r"\b(?:label|title|name)\b|\b(?:t|translate)\(")

TEXT_RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"Powered by Kamra - the open-source, agent-ready hotel PMS"), "Wifada PMS by Gulfotel"),
    (re.compile(r"\bKamra (Verify|Connect|Enterprise)\b"), r"\1"),
    (re.compile(r"\b(?:Kamra|Wifada) Agent\b"), "Zajil"),  # the in-app assistant's name
    (re.compile(r"\bKAMRA\b"), "WIFADA"),
    (re.compile(r"(?<![\w-])Kamra(?![A-Z\w-])"), "Wifada"),  # skips KamraDesk, X-Kamra-Event
    (re.compile(r"كامرا"), "وِفادة"),
]

PLACEHOLDER = "\u0000P{}\u0000"


def rebrand_text(text: str, code: bool) -> str:
    out_lines = []
    for line in text.split("\n"):
        saved: list[str] = []

        def protect(m: re.Match[str]) -> str:
            saved.append(m.group(0))
            return PLACEHOLDER.format(len(saved) - 1)

        for lit in PROTECTED_LITERALS:
            line = re.sub(re.escape(f'"{lit}"'), protect, line)
            line = re.sub(re.escape(f"'{lit}'"), protect, line)
        # "Kamra Agent" on its own is the Role's name (sent and compared as data),
        # unless the line shows it: a label, or text given to t()
        if code and (DATA_LINE.search(line) or not SHOWN_LINE.search(line)):
            line = re.sub(r"[\"']Kamra Agent[\"']", protect, line)
        for pattern, repl in TEXT_RULES:
            line = pattern.sub(repl, line)
        for i, original in enumerate(saved):
            line = line.replace(PLACEHOLDER.format(i), original)
        out_lines.append(line)
    return "\n".join(out_lines)


def drop_duplicate_keys(text: str) -> str:
    """A locale file after the rename can hold a key twice: "Kamra Verify"
    becomes "Verify", which the file already translates. Keep the key's own
    entry (a real translation) and drop the renamed one, so i18n:check passes.
    Works on lines, so the rest of the file keeps its exact form."""
    entry = re.compile(r'^\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")\s*,?\s*$')
    lines = text.split("\n")
    seen: dict[str, list[int]] = {}
    for i, line in enumerate(lines):
        m = entry.match(line)
        if m:
            seen.setdefault(json.loads(m.group(1)), []).append(i)
    drop: set[int] = set()
    for key, rows in seen.items():
        if len(rows) < 2:
            continue
        values = {i: json.loads(entry.match(lines[i]).group(2)) for i in rows}
        # what the app used so far (JSON.parse keeps the last), unless that one
        # is the renamed brand line left in English
        keep = next((i for i in reversed(rows) if values[i] != key), rows[-1])
        drop.update(i for i in rows if i != keep)
    if not drop:
        return text
    kept = [line for i, line in enumerate(lines) if i not in drop]
    # the last entry of the object must not end with a comma
    for i in range(len(kept) - 1, -1, -1):
        if kept[i].strip().startswith("}"):
            j = i - 1
            while j >= 0 and not kept[j].strip():
                j -= 1
            if j >= 0 and kept[j].rstrip().endswith(","):
                kept[j] = kept[j].rstrip()[:-1]
            break
    return "\n".join(kept)


def rewrite(path: pathlib.Path, fn) -> bool:
    before = path.read_text(encoding="utf-8")
    after = fn(before)
    if after != before:
        path.write_text(after, encoding="utf-8")
        return True
    return False


def main() -> None:
    changed: list[str] = []
    fe = ROOT / "frontend"

    # 1. Visible text
    for path in sorted((fe / "src").rglob("*")):
        if path.suffix in {".ts", ".tsx"} and path.is_file():
            if rewrite(path, lambda t: rebrand_text(t, code=True)):
                changed.append(str(path.relative_to(ROOT)))
    for path in [fe / "src" / "i18n" / "catalog.csv", fe / "index.html", fe / "public" / "manifest.webmanifest",
                 *sorted((fe / "src" / "i18n" / "locales").glob("*.json"))]:
        locale = path.suffix == ".json" and path.parent.name == "locales"
        if path.exists() and rewrite(path, lambda t, locale=locale: (
                drop_duplicate_keys(rebrand_text(t, code=False)) if locale
                else rebrand_text(t, code=False))):
            changed.append(str(path.relative_to(ROOT)))

    # 2. Address /kamra -> /pms in the browser (server keeps /kamra; proxy maps it)
    def to_pms(t: str) -> str:
        t = t.replace('ROUTER_BASENAME = import.meta.env.PROD ? "/kamra" : "/"', 'ROUTER_BASENAME = import.meta.env.PROD ? "/pms" : "/"')
        t = t.replace('startsWith("/kamra")', 'startsWith("/pms")')
        t = t.replace('{ scope: "/kamra" }', '{ scope: "/pms" }')
        t = t.replace('getRegistration("/kamra")', 'getRegistration("/pms")')
        t = t.replace(r"/^(\/kamra)?\/(book|", r"/^(\/pms)?\/(book|")  # guest pages keep their own language
        t = re.sub(r'(["`(\s])/kamra/', r"\1/pms/", t)
        return t

    # The worker that keeps the app open offline and shows phone alerts runs in the
    # browser, so it sees /pms. The server still names its pages /kamra/...
    def worker(t: str) -> str:
        t = t.replace('url: message.url || "/kamra"', 'url: (message.url || "/pms").replace(/^\\/kamra(?=\\/|$)/, "/pms")')
        t = t.replace('message.title || "Kamra"', 'message.title || "Wifada"')
        t = t.replace("frontend/apple-touch-180.png", "frontend/wifada-apple-touch-180.png")
        t = t.replace(r"/^\/kamra\/(book|stay)", r"/^\/pms\/(book|stay)")
        for old, new in (('SHELL_KEY = "/kamra"', 'SHELL_KEY = "/pms"'), ('data?.url || "/kamra"', 'data?.url || "/pms"'),
                         ('url === "/kamra/hk"', 'url === "/pms/hk"'), ('pathname.startsWith("/kamra")', 'pathname.startsWith("/pms")')):
            t = t.replace(old, new)
        return t

    if rewrite(ROOT / "kamra" / "www" / "kamra-sw.min.js", worker):
        changed.append("kamra/www/kamra-sw.min.js (/pms)")
    if rewrite(fe / "scripts" / "offline-check.mjs", lambda t: t.replace('"/kamra', '"/pms')):
        changed.append("frontend/scripts/offline-check.mjs (/pms)")

    for path in sorted((fe / "src").rglob("*.ts*")):
        if rewrite(path, to_pms):
            changed.append(str(path.relative_to(ROOT)) + " (/pms)")
    # 4c. The sidebar shows only Wifada: its icon and its logo in the screen's language
    #     (Arabic logo on Arabic screens, English otherwise; light and dark versions).
    #     The component is frontend/src/components/WifadaWordmark.tsx.
    def wordmark(t: str) -> str:
        mark = '<WifadaWordmark className="h-6 rtl:h-8" />'
        for old in ('<span className="block truncate text-sm font-semibold text-zinc-900">{brand.name}</span>',
                    '<img src={asset("gulfotel-logo.png")} alt={brand.name} '
                    'className="block h-5 w-auto dark:brightness-0 dark:invert" />',
                    '<BrandWordmark className="h-5 rtl:h-7" />'):
            t = t.replace(old, mark)
        t = t.replace('import { BrandWordmark } from "./components/BrandWordmark"',
                      'import { WifadaWordmark } from "./components/WifadaWordmark"')
        imp = 'import { WifadaWordmark } from "./components/WifadaWordmark"'
        if mark in t and imp not in t:
            t = t.replace('import { asset } from "./lib/asset"', 'import { asset } from "./lib/asset"\n' + imp, 1)
        return t

    if rewrite(fe / "src" / "AppShell.tsx", wordmark):
        changed.append("frontend/src/AppShell.tsx (wordmark)")
    rewrite(fe / "public" / "manifest.webmanifest", lambda t: t.replace('"/kamra"', '"/pms"'))

    # 3. Brand colour scale -> Gulfotel cobalt (light and dark)
    light = {"50": "#f1f5ff", "100": "#e6edff", "600": "#1b4dff", "700": "#123acc", "900": "#0d268a"}
    dark = {"50": "#0b1536", "100": "#121e47", "600": "#5c85ff", "700": "#8fb0ff", "900": "#e6edff"}
    kamra_light = {"50": "#ecf7f2", "100": "#d2ece0", "600": "#0f6b54", "700": "#0b5442", "900": "#073527"}
    kamra_dark = {"50": "#10312a", "100": "#154438", "600": "#189776", "700": "#41c39e", "900": "#cdeee0"}

    def recolour(t: str) -> str:
        for step in light:
            t = t.replace(f"--color-brand-{step}: {kamra_light[step]};", f"--color-brand-{step}: {light[step]};")
            t = t.replace(f"--color-brand-{step}: {kamra_dark[step]};", f"--color-brand-{step}: {dark[step]};")
        return t

    if rewrite(fe / "src" / "index.css", recolour):
        changed.append("frontend/src/index.css (colours)")

    # 3b. The sign-in screens write Kamra's greens out by hand
    def sign_in_colours(t: str) -> str:
        for old, new in (("#1E7B4F", "#1b4dff"), ("#00613a", "#123acc"), ("#1C3F38", "#0d268a"), ("#6f7a71", "#5c665e")):
            t = re.sub(old, new, t, flags=re.IGNORECASE)
        return t

    for name in ("Login.tsx", "UpdatePassword.tsx"):
        if rewrite(fe / "src" / "screens" / name, sign_in_colours):
            changed.append(f"frontend/src/screens/{name} (colours)")

    # 4. Logos and icons
    copies = {
        ASSETS / "mark.svg": [fe / "public" / "kamra-mark.svg", ROOT / "kamra" / "public" / "kamra-mark.svg"],
        ASSETS / "favicon-32.png": [fe / "public" / "favicon-32.png"],
        ASSETS / "apple-touch-180.png": [fe / "public" / "apple-touch-180.png"],
        ASSETS / "logo.png": [ROOT / "kamra" / "public" / "kamra-logo.png", ROOT / "kamra" / "public" / "kamra-horizontal.png"],
    }
    for src, targets in copies.items():
        for dst in targets:
            if dst.exists() and dst.read_bytes() != src.read_bytes():
                shutil.copyfile(src, dst)
                changed.append(str(dst.relative_to(ROOT)) + " (logo)")

    # 4b. Icons under Gulfotel file names, so browsers and the offline cache never reuse an
    #     old Kamra icon saved under the old name.
    new_icons = {
        ASSETS / "mark.svg": [fe / "public" / "gulfotel-mark.svg", ROOT / "kamra" / "public" / "gulfotel-mark.svg"],
        ASSETS / "favicon-32.png": [fe / "public" / "gulfotel-favicon-32.png", ROOT / "kamra" / "public" / "gulfotel-favicon-32.png"],
        ASSETS / "apple-touch-180.png": [fe / "public" / "gulfotel-apple-touch-180.png"],
        ASSETS / "logo.png": [fe / "public" / "gulfotel-logo.png"],
        # Wifada's own icon (petrol square, white hotel) and logo, used across the PMS
        ASSETS / "wifada-mark.svg": [fe / "public" / "wifada-mark.svg", ROOT / "kamra" / "public" / "wifada-mark.svg"],
        ASSETS / "wifada-favicon-32.png": [fe / "public" / "wifada-favicon-32.png", ROOT / "kamra" / "public" / "wifada-favicon-32.png"],
        ASSETS / "wifada-apple-touch-180.png": [fe / "public" / "wifada-apple-touch-180.png"],
        ASSETS / "wifada-mark-512.png": [fe / "public" / "wifada-mark-512.png"],
        ASSETS / "wifada-wordmark-ar.svg": [fe / "public" / "wifada-wordmark-ar.svg"],
        ASSETS / "wifada-wordmark-ar-dark.svg": [fe / "public" / "wifada-wordmark-ar-dark.svg"],
        ASSETS / "wifada-wordmark-en.svg": [fe / "public" / "wifada-wordmark-en.svg"],
        ASSETS / "wifada-wordmark-en-dark.svg": [fe / "public" / "wifada-wordmark-en-dark.svg"],
    }
    for src, targets in new_icons.items():
        for dst in targets:
            if not dst.exists() or dst.read_bytes() != src.read_bytes():
                shutil.copyfile(src, dst)
                changed.append(str(dst.relative_to(ROOT)) + " (icon)")

    def icon_names(t: str) -> str:
        for old, new in (('"kamra-mark.svg"', '"wifada-mark.svg"'), ('"gulfotel-mark.svg"', '"wifada-mark.svg"'),
                         ('"favicon-32.png"', '"wifada-favicon-32.png"'), ('"gulfotel-favicon-32.png"', '"wifada-favicon-32.png"'),
                         ('"apple-touch-180.png"', '"wifada-apple-touch-180.png"'),
                         ('"gulfotel-apple-touch-180.png"', '"wifada-apple-touch-180.png"')):
            t = t.replace(old, new)
        return t

    if rewrite(fe / "src" / "main.tsx", icon_names):
        changed.append("frontend/src/main.tsx (icons)")
    rewrite(fe / "public" / "manifest.webmanifest",
            lambda t: t.replace("/kamra-mark.svg", "/wifada-mark.svg").replace("/gulfotel-mark.svg", "/wifada-mark.svg")
                       .replace('/apple-touch-180.png"', '/wifada-apple-touch-180.png"').replace("/gulfotel-wifada-apple", "/wifada-apple")
                       .replace("/gulfotel-apple-touch-180.png", "/wifada-apple-touch-180.png"))

    # 5. Desk title, app launcher, theme colour, favicon of Frappe's own pages (login, desk)
    def hooks(t: str) -> str:
        if "website_context" not in t.split("# 	")[0] and "\nwebsite_context = " not in t:
            t += '\n# Gulfotel: favicon on Frappe pages (login, desk)\nwebsite_context = {"favicon": "/assets/kamra/wifada-favicon-32.png"}\n'
        t = t.replace('"/assets/kamra/kamra-mark.svg"', '"/assets/kamra/wifada-mark.svg"')
        t = t.replace('"/assets/kamra/gulfotel-mark.svg"', '"/assets/kamra/wifada-mark.svg"')
        t = t.replace('"/assets/kamra/gulfotel-favicon-32.png"', '"/assets/kamra/wifada-favicon-32.png"')
        t = t.replace('app_title = "Kamra"', 'app_title = "Wifada"')
        t = t.replace('"title": "Kamra",', '"title": "Wifada",')
        t = t.replace('"route": "/kamra",\n\t}', '"route": "/pms",\n\t}')
        t = t.replace('app_color = "#1E7B4F"', 'app_color = "#1B4DFF"')
        return t

    if rewrite(ROOT / "kamra" / "hooks.py", hooks):
        changed.append("kamra/hooks.py")

    print(f"rebrand: {len(changed)} change(s)")
    for c in changed:
        print("  ", c)


if __name__ == "__main__":
    main()
