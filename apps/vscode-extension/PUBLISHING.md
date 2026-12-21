# Publishing the Relic VS Code extension

This extension is published as `cupola.relic-vscode` to the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=cupola.relic-vscode) and [Open VSX](https://open-vsx.org/extension/cupola/relic-vscode) by [`.github/workflows/publish-vscode-extension.yml`](../../.github/workflows/publish-vscode-extension.yml).

The workflow runs on pushes to `main` when `apps/vscode-extension/package.json` changes version, and can be started by hand with `workflow_dispatch`.

## Repository secrets

The workflow reads these repository secrets. **None are configured in the repository yet.** Add them under **Settings → Secrets and variables → Actions** before the first publish.

| Secret     | Required | Used for                                                                                                                                                                                                                                                                            |
| ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OVSX_PAT` | Yes      | `ovsx publish` to Open VSX. Create a token at [open-vsx.org/user-settings/tokens](https://open-vsx.org/user-settings/tokens) for an account with publish access to the `cupola` namespace. The workflow fails when it is missing.                                                   |
| `VSCE_PAT` | No       | Legacy Azure DevOps personal access token for the VS Code Marketplace. When it is unset, the workflow uses Marketplace Trusted Publishing (`vsce publish --oidc`) instead. Microsoft is retiring global Marketplace PATs, so prefer Trusted Publishing and leave this secret unset. |

The `publisher` field in `package.json` (`cupola`) must match the Marketplace publisher and Open VSX namespace exactly, including case.

### VS Code Marketplace Trusted Publishing (no secret)

Trusted Publishing lets the workflow publish to the Marketplace using a short-lived OIDC credential instead of `VSCE_PAT`. Create a policy once:

1. Sign in at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) and open the `cupola` publisher.
2. Open **Trusted Publishing** and create a policy with repository owner `heycupola`, repository `relic`, and workflow `publish-vscode-extension.yml`. Leave **Environment** empty because the publish job does not use a GitHub environment.
3. Make sure `VSCE_PAT` is not set. The publish job has `id-token: write` and runs `vsce publish --oidc` when `VSCE_PAT` is empty.

### Open VSX

The workflow uses `ovsx` 1.2.0 with `OVSX_PAT`. Open VSX also supports trusted publishing, but that needs a newer `ovsx` CLI (`--trusted-publishing`). If you migrate to it, register the workflow at [open-vsx.org/user-settings/trusted-publishers](https://open-vsx.org/user-settings/trusted-publishers), remove `OVSX_PAT` from the publish step, and update the `ovsx` devDependency. An `OVSX_PAT` value always takes precedence over trusted publishing.

## What the workflow produces

For every version that changes, the package job:

1. Builds `dist/extension.js` and packages `relic-vscode.vsix`.
2. Rejects any VSIX whose contents differ from the allowlist in the workflow (`extension.vsixmanifest`, `[Content_Types].xml`, `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE.txt`, `images/icon.png`, `dist/extension.js`).
3. Generates an SPDX JSON SBOM (`relic-vscode.spdx.json`) from the VSIX contents with Syft, plus a source SBOM (`relic-vscode-source.spdx.json`) from the repository manifests with `node_modules` excluded.
4. Signs the VSIX and both SBOMs with Sigstore cosign using keyless GitHub OIDC signing, producing `.sigstore.json` bundles.
5. Creates GitHub artifact attestations for the VSIX build provenance and for the VSIX contents SBOM.

The VSIX and the attestation files are uploaded as workflow artifacts. The SBOM and signature files are kept for 90 days; the GitHub attestations are stored with the repository.

## Publishing locally

From `apps/vscode-extension`:

```bash
bun install
bun run package
unzip -l relic-vscode.vsix
```

`bun run package` builds the extension and writes `relic-vscode.vsix`. Do not commit a local build over the checked-in VSIX.

To publish manually, set the same credentials the workflow uses and run `bunx vsce publish --packagePath relic-vscode.vsix --no-dependencies --oidc` (or with `VSCE_PAT`) and `bunx ovsx publish --packagePath relic-vscode.vsix`.

## Versioning

Changesets manage the version in `apps/vscode-extension/package.json` and `CHANGELOG.md`. A version change on `main` triggers the workflow automatically. A `workflow_dispatch` run forces the package and publish jobs even when the version did not change.

Before the first listing, confirm:

- The `cupola` publisher exists on the VS Code Marketplace and the `cupola` namespace exists on Open VSX.
- `OVSX_PAT` is set, or Open VSX trusted publishing is configured and the workflow updated.
- A Marketplace Trusted Publishing policy exists for this repository and workflow, or a valid `VSCE_PAT` is set.
- `README.md`, `CHANGELOG.md`, and `LICENSE` are present in the VSIX.

## Verifying a build

Once published, the VSIX uploaded by a workflow run can be verified against the attestation:

```bash
gh attestation verify relic-vscode.vsix --repo heycupola/relic
cosign verify-blob relic-vscode.vsix \
  --bundle relic-vscode.vsix.sigstore.json \
  --certificate-identity-regexp '^https://github\.com/heycupola/relic/\.github/workflows/publish-vscode-extension\.yml@.*$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```
