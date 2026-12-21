#!/bin/sh
# Builds a universal Relic Desktop app, signs it with a Developer ID certificate,
# notarizes and staples it, then writes dist/Relic-Desktop-<version>.zip.
#
# Required environment:
#   SIGN_IDENTITY   Developer ID Application identity (or set NOTARIZE=0 for a signed dry run)
#   NOTARY_KEY_PATH, NOTARY_KEY_ID, NOTARY_ISSUER_ID   App Store Connect API key for notarytool
# Optional:
#   VERSION (default: apps/desktop/VERSION), BUILD_NUMBER (default: 1), NOTARIZE (default: 1)
set -eu

cd "$(dirname "$0")/.."

VERSION="${VERSION:-$(tr -d '[:space:]' < VERSION)}"
BUILD_NUMBER="${BUILD_NUMBER:-1}"
SIGN_IDENTITY="${SIGN_IDENTITY:-}"
DIST="${DIST:-dist}"
APP=".build/Relic Desktop.app"
ZIP="$DIST/Relic-Desktop-$VERSION.zip"

if [ -z "$SIGN_IDENTITY" ]; then
  echo "SIGN_IDENTITY is required (for example 'Developer ID Application: ...')." >&2
  exit 1
fi
if [ "$SIGN_IDENTITY" = "-" ] && [ "${NOTARIZE:-1}" != "0" ]; then
  echo "SIGN_IDENTITY must be a Developer ID Application identity, not ad-hoc." >&2
  exit 1
fi
if grep -q "REPLACE_WITH_SPARKLE_EDDSA_PUBLIC_KEY" Resources/Info.plist; then
  echo "Set SUPublicEDKey in apps/desktop/Resources/Info.plist before releasing." >&2
  exit 1
fi

VERSION="$VERSION" BUILD_NUMBER="$BUILD_NUMBER" SIGN_IDENTITY="$SIGN_IDENTITY" \
  ARCHS="arm64 x86_64" sh scripts/bundle.sh

/usr/bin/lipo -verify_arch arm64 "$APP/Contents/MacOS/RelicDesktop"
/usr/bin/lipo -verify_arch x86_64 "$APP/Contents/MacOS/RelicDesktop"
/usr/bin/codesign --verify --deep --strict --verbose=2 "$APP"

mkdir -p "$DIST"
NOTARIZE_ZIP="$DIST/.notarize.zip"
rm -f "$ZIP" "$NOTARIZE_ZIP"
# notarytool takes a zip of the signed app; staple the app itself before final packaging.
/usr/bin/ditto -c -k --sequesterRsrc --keepParent "$APP" "$NOTARIZE_ZIP"

if [ "${NOTARIZE:-1}" = "1" ]; then
  : "${NOTARY_KEY_PATH:?NOTARY_KEY_PATH is required for notarization}"
  : "${NOTARY_KEY_ID:?NOTARY_KEY_ID is required for notarization}"
  : "${NOTARY_ISSUER_ID:?NOTARY_ISSUER_ID is required for notarization}"

  NOTARY_ERR="$DIST/.notarize.err"
  set +e
  notary_output=$(xcrun notarytool submit "$NOTARIZE_ZIP" \
    --key "$NOTARY_KEY_PATH" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID" \
    --wait --output-format json 2>"$NOTARY_ERR")
  notary_exit=$?
  set -e
  cat "$NOTARY_ERR" >&2
  rm -f "$NOTARY_ERR"
  printf '%s\n' "$notary_output"

  notary_status=$(printf '%s' "$notary_output" | python3 -c 'import json, sys
try:
    print(json.load(sys.stdin).get("status", ""))
except Exception:
    print("")' 2>/dev/null || true)
  if [ "$notary_exit" -ne 0 ] || [ "$notary_status" != "Accepted" ]; then
    submission_id=$(printf '%s' "$notary_output" | python3 -c 'import json, sys
try:
    print(json.load(sys.stdin).get("id", ""))
except Exception:
    print("")' 2>/dev/null || true)
    if [ -n "$submission_id" ]; then
      echo "Fetching notarization log for $submission_id" >&2
      xcrun notarytool log "$submission_id" \
        --key "$NOTARY_KEY_PATH" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID" >&2 || true
    fi
    echo "Notarization failed (status: ${notary_status:-unknown})." >&2
    exit 1
  fi

  xcrun stapler staple "$APP"
  xcrun stapler validate "$APP"
  /usr/bin/codesign --verify --deep --strict "$APP"
  /usr/sbin/spctl --assess --type execute --verbose=4 "$APP"
fi

rm -f "$NOTARIZE_ZIP"
/usr/bin/ditto -c -k --sequesterRsrc --keepParent "$APP" "$ZIP"
/usr/bin/unzip -tq "$ZIP"
shasum -a 256 "$ZIP"
echo "Release archive: $ZIP"
