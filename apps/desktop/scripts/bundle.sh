#!/bin/sh
# Builds a release binary and wraps it in an app bundle at
# .build/Relic Desktop.app. Does not install, launch, notarize or publish anything.
#
# Environment:
#   VERSION         marketing version (default: apps/desktop/VERSION)
#   BUILD_NUMBER    numeric CFBundleVersion (default: 1)
#   SIGN_IDENTITY   codesign identity (default: "-", ad-hoc)
#   ARCHS           space-separated architectures (default: host architecture)
#   UPDATE_FEED_URL Sparkle feed URL (default: production; empty disables updates)
set -eu

cd "$(dirname "$0")/.."

VERSION="${VERSION:-$(tr -d '[:space:]' < VERSION)}"
BUILD_NUMBER="${BUILD_NUMBER:-1}"
SIGN_IDENTITY="${SIGN_IDENTITY:--}"
ARCHS="${ARCHS:-$(uname -m)}"
FEED_URL="${UPDATE_FEED_URL-https://raw.githubusercontent.com/heycupola/relic/desktop-appcast/appcast.xml}"

case "$VERSION" in
  ''|*[!0-9A-Za-z._-]*) echo "Invalid VERSION: $VERSION" >&2; exit 1 ;;
esac
case "$BUILD_NUMBER" in
  ''|*[!0-9]*) echo "Invalid BUILD_NUMBER: $BUILD_NUMBER" >&2; exit 1 ;;
esac

build_flags=""
for arch in $ARCHS; do
  build_flags="$build_flags --arch $arch"
done

# shellcheck disable=SC2086
swift build -c release $build_flags --product RelicDesktop \
  -Xlinker -rpath -Xlinker @loader_path/../Frameworks
# shellcheck disable=SC2086
BIN_DIR="$(swift build -c release $build_flags --show-bin-path)"
BIN="$BIN_DIR/RelicDesktop"
SPARKLE="$BIN_DIR/Sparkle.framework"
if [ ! -d "$SPARKLE" ]; then
  echo "Sparkle.framework was not produced by swift build." >&2
  exit 1
fi

APP=".build/Relic Desktop.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Frameworks" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/RelicDesktop"
ditto "$SPARKLE" "$APP/Contents/Frameworks/Sparkle.framework"
iconutil -c icns Resources/AppIcon.iconset -o "$APP/Contents/Resources/AppIcon.icns"

# The accent color named by NSAccentColorName. actool comes with Xcode, not with the
# Command Line Tools. Info.plist already has the key, so the partial plist is discarded.
if xcrun --find actool >/dev/null 2>&1; then
  ASSETS_TMP="$(mktemp -d)"
  trap 'rm -rf "$ASSETS_TMP"' EXIT
  xcrun actool "$PWD/Resources/Assets.xcassets" \
    --compile "$PWD/$APP/Contents/Resources" \
    --platform macosx --minimum-deployment-target 14.0 --target-device mac \
    --accent-color AccentColor \
    --output-partial-info-plist "$ASSETS_TMP/partial.plist" \
    --output-format human-readable-text --errors --warnings
  if [ ! -f "$APP/Contents/Resources/Assets.car" ]; then
    echo "actool did not produce Assets.car." >&2
    exit 1
  fi
else
  echo "Warning: actool not found (it needs Xcode). The app will use the system accent color." >&2
fi

sed -e "s|__VERSION__|$VERSION|g" \
    -e "s|__BUILD_NUMBER__|$BUILD_NUMBER|g" \
    -e "s|__FEED_URL__|$FEED_URL|g" \
    Resources/Info.plist > "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist" >/dev/null

FRAMEWORK="$APP/Contents/Frameworks/Sparkle.framework"
NESTED="$FRAMEWORK/Versions/B"

if [ "$SIGN_IDENTITY" = "-" ]; then
  # Ad-hoc builds cannot use hardened runtime with the embedded framework.
  for item in "$NESTED/Autoupdate" "$NESTED/Updater.app" \
    "$NESTED/XPCServices/Downloader.xpc" "$NESTED/XPCServices/Installer.xpc" "$FRAMEWORK"; do
    codesign --force --preserve-metadata=entitlements,identifier --sign - "$item"
  done
  codesign --force --sign - "$APP"
else
  for item in "$NESTED/Autoupdate" "$NESTED/Updater.app" \
    "$NESTED/XPCServices/Downloader.xpc" "$NESTED/XPCServices/Installer.xpc" "$FRAMEWORK"; do
    codesign --force --preserve-metadata=entitlements,identifier --options runtime --timestamp --sign "$SIGN_IDENTITY" "$item"
  done
  codesign --force --options runtime --timestamp --sign "$SIGN_IDENTITY" "$APP"
fi

codesign --verify --deep --strict "$APP"
echo "Built $APP ($VERSION build $BUILD_NUMBER)"
