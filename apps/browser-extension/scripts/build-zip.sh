#!/bin/sh
# Build the Chrome Web Store upload archive from the extension runtime files.
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "$root/dist"

python3 - "$root" <<'PY'
import json
import pathlib
import re
import sys
import zipfile

root = pathlib.Path(sys.argv[1])
manifest_path = root / "manifest.json"
try:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
except Exception as error:
    raise SystemExit(f"Invalid manifest.json: {error}")

if manifest.get("manifest_version") != 3:
    raise SystemExit("manifest.json must use manifest_version 3")

version = manifest.get("version")
if not isinstance(version, str) or not re.fullmatch(r"\d+(?:\.\d+){0,3}", version):
    raise SystemExit("manifest.json needs a numeric version")

allowed_permissions = {"activeTab", "scripting", "nativeMessaging"}
permissions = manifest.get("permissions", [])
if not isinstance(permissions, list) or set(permissions) != allowed_permissions:
    raise SystemExit(f"Unexpected permissions: {permissions!r}")
for forbidden in (
    "host_permissions",
    "optional_permissions",
    "content_scripts",
    "background",
    "web_accessible_resources",
    "externally_connectable",
):
    if forbidden in manifest:
        raise SystemExit(f"manifest.json must not declare {forbidden}")

csp = manifest.get("content_security_policy", {}).get("extension_pages", "")
for forbidden in ("http:", "https:", "unsafe-inline", "unsafe-eval", "*"):
    if forbidden in csp:
        raise SystemExit(f"Extension CSP must not contain {forbidden!r}")

required_icons = {"16", "32", "48", "128"}
icons = manifest.get("icons", {})
if not isinstance(icons, dict) or set(icons) != required_icons:
    raise SystemExit(
        f"manifest.json must declare icons 16, 32, 48, and 128; got {sorted(icons)}"
    )
action = manifest.get("action", {})
action_icons = action.get("default_icon", {})
if not isinstance(action_icons, dict) or set(action_icons) != required_icons:
    raise SystemExit("action.default_icon must declare 16, 32, 48, and 128")
if action.get("default_popup") != "popup.html":
    raise SystemExit("action.default_popup must be popup.html")

runtime_files = [
    "manifest.json",
    "popup.html",
    "popup.css",
    "popup.js",
    "fill.html",
    "fill-window.js",
    "fill.js",
    "host.js",
    "password.js",
    "icons/dots-atom.svg",
    "icons/dots-lock.svg",
    "icons/icon-16.png",
    "icons/icon-32.png",
    "icons/icon-48.png",
    "icons/icon-128.png",
]
for name in runtime_files:
    path = root / name
    if not path.is_file() or path.stat().st_size == 0:
        raise SystemExit(f"Missing runtime file: {name}")
for name in list(icons.values()) + list(action_icons.values()):
    if not (root / name).is_file():
        raise SystemExit(f"Manifest references missing icon: {name}")

forbidden_source = [
    "chrome.storage",
    "localStorage",
    "sessionStorage",
    "indexedDB",
    "eval(",
    "new Function",
    "importScripts",
    "XMLHttpRequest",
    "WebSocket",
    "fetch(",
]
for name in runtime_files:
    if not name.endswith((".js", ".html", ".css")):
        continue
    text = (root / name).read_text(encoding="utf-8")
    for token in forbidden_source:
        if token in text:
            raise SystemExit(f"{name} contains forbidden runtime pattern: {token}")
    if name.endswith(".html") and re.search(
        r"""(?:src|href)\s*=\s*["']https?://""", text, re.IGNORECASE
    ):
        raise SystemExit(f"{name} references a remote resource")

out = root / "dist" / f"relic-chrome-extension-{version}.zip"
if out.exists():
    out.unlink()
with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    for name in runtime_files:
        info = zipfile.ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        archive.writestr(info, (root / name).read_bytes())

print(f"Built {out}")
with zipfile.ZipFile(out) as archive:
    for info in archive.infolist():
        print(f"  {info.filename} ({info.file_size} bytes)")
PY
