#!/bin/sh
# Adds a release archive to appcast.xml using Sparkle's generate_appcast.
#
# Required environment:
#   SPARKLE_TOOLS               directory containing Sparkle's bin/ tools
#   SPARKLE_PRIVATE_KEY_FILE    exported EdDSA private key file (generate_keys -x)
#   VERSION                     marketing version of the release
# Arguments: <archive-zip> <feed-directory> [release-notes.md]
# The feed directory may already contain appcast.xml from the previous release.
set -eu

if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
  echo "Usage: $0 <archive-zip> <feed-directory> [release-notes.md]" >&2
  exit 2
fi

TOOLS="${SPARKLE_TOOLS:?SPARKLE_TOOLS is required}"
KEY_FILE="${SPARKLE_PRIVATE_KEY_FILE:?SPARKLE_PRIVATE_KEY_FILE is required}"
VERSION="${VERSION:?VERSION is required}"
ZIP="$1"
FEED_DIR="$2"
NOTES="${3:-}"

GENERATE_APPCAST="$TOOLS/bin/generate_appcast"
SIGN_UPDATE="$TOOLS/bin/sign_update"
if [ ! -x "$GENERATE_APPCAST" ] || [ ! -x "$SIGN_UPDATE" ]; then
  echo "Sparkle tools not found in $TOOLS/bin" >&2
  exit 1
fi

mkdir -p "$FEED_DIR"
# Only stage the previous feed and the new archive so older archives in the feed
# directory are not re-processed with the new download URL prefix.
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/relic-appcast.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT HUP INT TERM

if [ -f "$FEED_DIR/appcast.xml" ]; then
  cp "$FEED_DIR/appcast.xml" "$STAGE/appcast.xml"
fi
ARCHIVE_NAME="$(basename "$ZIP")"
NOTES_NAME="$(basename "$ZIP" .zip).md"
cp "$ZIP" "$STAGE/$ARCHIVE_NAME"
if [ -n "$NOTES" ]; then
  cp "$NOTES" "$STAGE/$NOTES_NAME"
fi

"$GENERATE_APPCAST" \
  --ed-key-file "$KEY_FILE" \
  --download-url-prefix "https://github.com/heycupola/relic/releases/download/desktop-v$VERSION/" \
  --link "https://withrelic.com" \
  --maximum-deltas 0 \
  "$STAGE"

cp "$STAGE/appcast.xml" "$FEED_DIR/appcast.xml"
if [ -f "$STAGE/$NOTES_NAME" ]; then
  cp "$STAGE/$NOTES_NAME" "$FEED_DIR/$NOTES_NAME"
fi

APPCAST="$FEED_DIR/appcast.xml"
"$SIGN_UPDATE" --verify --ed-key-file "$KEY_FILE" "$APPCAST"

python3 - "$APPCAST" <<'PY'
import sys
import xml.etree.ElementTree as ET

path = sys.argv[1]
root = ET.parse(path).getroot()
ns = "{http://www.andymatuschak.org/xml-namespaces/sparkle}"
enclosures = list(root.iter("enclosure"))
if not enclosures:
    raise SystemExit("appcast has no update enclosures")
for enclosure in enclosures:
    if not enclosure.get(ns + "edSignature"):
        raise SystemExit(f"missing edSignature for {enclosure.get('url')}")
PY

echo "Updated $APPCAST"
