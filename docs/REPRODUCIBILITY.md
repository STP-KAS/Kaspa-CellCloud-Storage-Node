# Reproducibility and provenance

Two artifacts make a release easier to inspect. Neither makes the Windows
installer bit-for-bit reproducible yet.

## Source bundle

A source bundle contains every file in `SOURCE_MANIFEST.json` plus its hash. It is
a deterministic JSON transport of the reviewed snapshot.

```sh
node scripts/source-bundle.mjs create --out source-bundle.json
node scripts/source-bundle.mjs verify source-bundle.json
node scripts/source-bundle.mjs verify source-bundle.json --extract ./source
```

The verifier checks:

- the manifest hash and source commit;
- the exact file set and count;
- every byte and SHA-256;
- path safety before extraction.

An auditor can extract the bundle and run the tests and the release audit on the
same bytes.

## Provenance

`provenance.json` records the source commit, manifest hash, package version, Node
version, platform and the hashes of the build inputs. If an installer is supplied,
its size and SHA-256 are included.

```sh
node scripts/provenance.mjs create --installer CellCloud-Node.exe --out provenance.json
node scripts/provenance.mjs verify provenance.json --installer CellCloud-Node.exe
```

CI creates and verifies both artifacts on every push.

## Payload manifest

The Windows build stages the runtime, the app, dependencies and the k@sMail kit,
then sets every staged file timestamp to the source commit time and writes
`PAYLOAD_MANIFEST.json` inside the payload. A copy is published as
`CellCloud-Node-Payload.json`.

```sh
node windows/payload.mjs verify --root <payload>
```

The manifest records every relative path, size and SHA-256, plus a combined
`payloadSha256`. It excludes itself and rejects links or special files. The build
creates and verifies it before Inno Setup runs.

The payload is deterministic and independently verifiable. Two builds of the same
commit, absolute checkout path and toolchain produced the identical installer
SHA-256 (`be883266…`, 43 670 581 bytes) and the identical payload hash
(`f26adc9a…`, 3 826 files). The build uses a fixed staging directory and fixed
timestamps for files, directories and the payload manifest.

A different absolute checkout path can change the embedded source path, so an
independent rebuild should use the same path or a path-normalization step.

## What is still not reproducible

- The installer embeds Node.js, Caddy and the k@sMail kit; their builds are not
  reproduced here.
- Windows Authenticode signing is not present.
- A different absolute checkout path can change the embedded source path.
- A third party must still review the protocol and the threat model.

The source bundle and provenance close the "what exactly was reviewed" gap. They
do not close the independent-audit or reproducible-installer blockers.

## Release use

Publish `SOURCE_MANIFEST.json`, `source-bundle.json`, `provenance.json`, the
installer and its `.sha256` together. Keep the verification output with the
release notes.
