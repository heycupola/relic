# Releasing Relic Desktop

Public releases are built, signed, notarized, stapled, published and distributed
by [`.github/workflows/desktop-release.yml`](../../.github/workflows/desktop-release.yml).
Pushing a `desktop-vX.Y.Z` tag (or running the workflow manually with the
matching version) does all of it:

1. Runs the Swift tests (`swift test`).
2. Builds a universal (arm64 + x86_64) app with Sparkle embedded.
3. Signs Sparkle's nested helpers and the app with a Developer ID Application
   certificate, hardened runtime and secure timestamp.
4. Submits the signed app to Apple's notary service, waits for acceptance,
   staples the ticket to the app, and checks Gatekeeper acceptance.
5. Publishes `Relic-Desktop-X.Y.Z.zip` and `appcast.xml` on the GitHub release
   `desktop-vX.Y.Z`.
6. Updates the signed Sparkle appcast on the `desktop-appcast` branch, which is
   what `SUFeedURL` points to:
   `https://raw.githubusercontent.com/heycupola/relic/desktop-appcast/appcast.xml`
7. Updates `Casks/relic-desktop.rb` in `heycupola/homebrew-tap`.

## Repository secrets

Add them under Settings → Secrets and variables → Actions. The workflow fails
before building if any are missing.

| Secret | What it is |
| --- | --- |
| `MACOS_CERTIFICATE` | Base64 of a `.p12` exported from Keychain Access containing the **Developer ID Application** certificate and its private key. |
| `MACOS_CERTIFICATE_PASSWORD` | Password used when exporting that `.p12`. |
| `APP_STORE_CONNECT_API_KEY_ID` | Key ID of an App Store Connect API key (App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys) with at least the Developer role. |
| `APP_STORE_CONNECT_API_ISSUER_ID` | Issuer ID shown above the team keys list. |
| `APP_STORE_CONNECT_API_PRIVATE_KEY` | Base64 of the downloaded `AuthKey_<KEY_ID>.p8` file. The `.p8` can only be downloaded once. |
| `SPARKLE_PRIVATE_KEY` | Base64 of the Sparkle EdDSA private key file exported with `generate_keys -x`. |
| `HOMEBREW_TAP_TOKEN` | A token with `contents: write` on `heycupola/homebrew-tap`. Already used by the CLI release workflow. |

Base64 on macOS: `base64 -i file.p12 | pbcopy`.

## One-time Sparkle key setup

The Sparkle key is configured: `apps/desktop/Resources/Info.plist` holds the
public key in `SUPublicEDKey`, and the `SPARKLE_PRIVATE_KEY` secret holds the
matching private key. Repeat these steps only to rotate the key. The release
workflow refuses to run if `SUPublicEDKey` is the placeholder
`REPLACE_WITH_SPARKLE_EDDSA_PUBLIC_KEY`.

1. Download the Sparkle 2.11.0 release archive from
   https://github.com/sparkle-project/Sparkle/releases/tag/2.11.0 on a Mac with
   an unlocked login keychain.
2. Run `./bin/generate_keys`. It stores the private key in your login keychain
   and prints the public key.
3. Put the printed public key in `apps/desktop/Resources/Info.plist` under
   `SUPublicEDKey`, and commit that change.
4. Export the private key: `./bin/generate_keys -x sparkle_private_key.txt`.
   Base64 it (`base64 -i sparkle_private_key.txt | pbcopy`) and save the result
   as the `SPARKLE_PRIVATE_KEY` repository secret. Delete the local file.
5. Back up the private key somewhere safe. Every future update must be signed
   with it; losing it means existing installs cannot verify new updates.

The app uses a signed Sparkle feed: `SURequireSignedFeed`,
`SUVerifyUpdateBeforeExtraction` and `SURequireFeedBundleIdentifier` are all
enabled. `generate_appcast` signs both the appcast and the update archives, and
the release workflow verifies the feed signature before publishing it.

## Cutting a release

1. Update `apps/desktop/VERSION` and the matching section in
   `apps/desktop/CHANGELOG.md`. The workflow rejects a tag whose version does
   not match `apps/desktop/VERSION`.
2. Commit and push the change.
3. Tag and push:

   ```sh
   git tag desktop-vX.Y.Z
   git push origin desktop-vX.Y.Z
   ```

   Alternatively run the **Release Relic Desktop** workflow manually with the
   version input. The build number (`CFBundleVersion`) comes from the workflow
   run number and must increase for Sparkle to see a newer update.
4. Watch the workflow. It publishes the GitHub release, updates the appcast
   branch, and pushes the updated cask to `heycupola/homebrew-tap`.

## Local checks

```sh
cd apps/desktop
swift test
sh scripts/bundle.sh                              # ad-hoc app at .build/Relic Desktop.app
SIGN_IDENTITY=- NOTARIZE=0 sh scripts/release.sh  # universal ad-hoc dry run (after setting SUPublicEDKey)
```

`scripts/package-preview.sh` builds the preview kit with `UPDATE_FEED_URL=`, so
preview builds have automatic updates disabled. Local `swift run` builds also
have no Sparkle feed in their Info.plist and show updates as unavailable.

## Homebrew

The cask source lives at `homebrew/relic-desktop.rb`. Users install with:

```sh
brew install --cask heycupola/tap/relic-desktop
```

The cask sets `auto_updates true` because Sparkle updates the app in place.
`brew upgrade` still updates the cask metadata, and `brew uninstall --zap`
removes preferences and caches.
