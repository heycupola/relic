#!/bin/sh
# Builds a release binary and wraps it in an ad-hoc signed, menu-bar-only app bundle
# at .build/Relic Desktop.app. Does not install, launch or notarize anything.
set -eu

cd "$(dirname "$0")/.."
swift build -c release --product RelicDesktop
BIN="$(swift build -c release --show-bin-path)/RelicDesktop"
APP=".build/Relic Desktop.app"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp "$BIN" "$APP/Contents/MacOS/RelicDesktop"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>com.relic.desktop</string>
  <key>CFBundleName</key><string>Relic Desktop</string>
  <key>CFBundleDisplayName</key><string>Relic Desktop</string>
  <key>CFBundleExecutable</key><string>RelicDesktop</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - --options runtime "$APP"
echo "Built $APP"
