#!/bin/sh
# Build a local, native-architecture kit. No installations, publication or developer identity.
set -eu

desktop=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$desktop/../.." && pwd)
arch=$(uname -m)
case "$(uname -s)/$arch" in
  Darwin/arm64) platform=darwin-arm64 ;;
  Darwin/x86_64) platform=darwin-x64 ;;
  *) echo "Build this preview on an Apple Silicon or Intel Mac." >&2; exit 1 ;;
esac

name="Relic-Preview-$platform"
out="$desktop/dist"
mkdir -p "$out"
stage=$(mktemp -d "$out/.kit.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
trap 'exit 1' HUP INT TERM
kit="$stage/$name"
mkdir -p "$kit/bin" "$stage/home"

(cd "$root/packages/runner" && cargo build --release --offline)
cp "$root/packages/runner/target/release/librelic_runner.dylib" "$kit/bin/"
(
  cd "$root/apps/cli"
  bun run build
  native=$(bun --no-env-file -e 'console.log((await import(`@opentui/core-${process.platform}-${process.arch}`)).default)')
  cp "$native" "$kit/bin/libopentui.dylib"
  bun build --compile dist/cli.js --outfile "$kit/bin/relic"
)
for binary in relic librelic_runner.dylib libopentui.dylib; do
  /usr/bin/lipo -verify_arch "$arch" "$kit/bin/$binary"
done

sh "$desktop/scripts/bundle.sh"
/usr/bin/ditto "$desktop/.build/Relic Desktop.app" "$kit/Relic Desktop.app"
/usr/bin/codesign --verify --deep --strict "$kit/Relic Desktop.app"

# Keep the two distinct privilege sets. Never archive a developer checkout, a
# configured host manifest, browser storage, local credentials or a test fixture.
for extension in browser-extension browser-fill; do
  source="$root/apps/$extension"
  target="$kit/apps/$extension"
  mkdir -p "$target/native-host"
  for asset in README.md manifest.json popup.css popup.html popup.js; do
    cp "$source/$asset" "$target/"
  done
  if [ "$extension" = browser-fill ]; then
    cp "$source/fill.js" "$target/"
    host=com.withrelic.browser_fill
    wrapper=relic-browser-fill
  else
    host=com.withrelic.browser_host
    wrapper=relic-browser-host
  fi
  cp "$source/native-host/$host.json.template" "$source/native-host/$wrapper.sh.template" "$target/native-host/"
done
cp "$root/LICENSE" "$kit/"
cp "$desktop/PREVIEW.md" "$kit/README.md"

# Verify the bundled app's CLI contract without consulting the operator's home or session.
(
  cd "$stage/home"
  help=$(env -i HOME="$stage/home" PATH=/usr/bin:/bin RELIC_TELEMETRY=false "$kit/bin/relic" vault list --help)
  case "$help" in
    *--with-expiry*) ;;
    *) echo "Bundled CLI is missing the desktop expiry contract." >&2; exit 1 ;;
  esac
)
/usr/bin/ditto -c -k --norsrc --noextattr --keepParent "$kit" "$stage/$name.zip"
/usr/bin/unzip -tq "$stage/$name.zip"
mv -f "$stage/$name.zip" "$out/$name.zip"
echo "Local preview: $out/$name.zip"
