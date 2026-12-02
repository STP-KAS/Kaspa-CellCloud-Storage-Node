# Signed updates

The Testnet pilot uses a signed update manifest so nodes can update without a
manual request from the operator.

## Trust anchor

Only the **update public key** ships with the node:

```text
9bd6d782e837a5054f920030fd3f1d923a0b943c9c34d3ef5a8fb33e4d6b6883
```

The matching private key stays offline. It is not stored in the repository, the
installer or a release asset.

## Manifest

`update.json` is attached to every release:

```json
{
  "body": {
    "protocol": "cellcloud-update",
    "version": 1,
    "network": "testnet-10",
    "channel": "windows-testnet",
    "build": 34,
    "release": "windows-testnet.34",
    "appVersion": "0.2.0-testnet.34",
    "publishedAt": 1796240000000,
    "minimumBuild": 20,
    "installer": {
      "url": "https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/releases/download/windows-testnet.34/CellCloud-Node-Testnet-0.2.0-testnet.34-Windows-x64.exe",
      "bytes": 43600000,
      "sha256": "<64 hex characters>"
    }
  },
  "signature": "<128 hex characters>"
}
```

The verifier checks:

- Ed25519 signature over the canonical body;
- `testnet-10` and the `windows-testnet` channel;
- `release` and `appVersion` match `build`;
- the installer URL is HTTPS on `github.com`, inside this repository and the
  matching release tag, and ends in `.exe`;
- installer size and SHA-256;
- no downgrade (`build` must be greater than the installed build);
- `minimumBuild` allows the installed build to update automatically.

## Create a manifest

```sh
node scripts/update-manifest.mjs create \
  --installer .local/release-34/CellCloud-Node-Testnet-0.2.0-testnet.34-Windows-x64.exe \
  --build 34 \
  --key .local/updates/signing.key \
  --out update.json
```

Attach `update.json` to the GitHub release. `releases/latest/download/update.json`
is the default URL used by nodes.

## Check and download

```sh
node scripts/update-check.mjs --current-build 33
node scripts/update-check.mjs --current-build 33 --download --dir .local/updates
```

## Apply on Windows

```powershell
.\scripts\auto-update.ps1 -Install
```

The helper reads `build.json` from the installed app, verifies the manifest,
downloads and hashes the installer, stops the app, node and Caddy, runs the
installer silently, starts the updated app and checks port 8080. Every step is
written to `%LOCALAPPDATA%\CellCloudNode\updates\auto-update.log`.

Schedule it daily at 04:00:

```powershell
schtasks /Create /TN "CellCloud Auto Update" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File \"$env:LOCALAPPDATA\Programs\CellCloud Node\app\scripts\auto-update.ps1\" -Install" /SC DAILY /ST 04:00 /F
```

## Rollback

The updater keeps downloaded installers under
`%LOCALAPPDATA%\CellCloudNode\updates`. If the new build fails to start, install
the previous `.exe` manually. The data folder and node identity are not changed
by an update.

## Limits

- The installer is not Authenticode-signed yet. The update manifest is signed;
  the node trusts the pinned update key, not the Windows publisher.
- The updater is Windows-only. CLI nodes update from the repository.
- An update cannot skip below `minimumBuild`; those nodes need a manual install.
- Testnet only. Mainnet updates require a separate key and review process.
