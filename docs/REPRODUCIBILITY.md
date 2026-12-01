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

## What is still not reproducible

- Inno Setup adds timestamps and its own metadata to the installer.
- The installer embeds Node.js, Caddy and the k@sMail kit; their builds are not
  reproduced here.
- Windows Authenticode signing is not present.
- A third party must still review the protocol and the threat model.

The source bundle and provenance close the "what exactly was reviewed" gap. They
do not close the independent-audit or reproducible-installer blockers.

## Release use

Publish `SOURCE_MANIFEST.json`, `source-bundle.json`, `provenance.json`, the
installer and its `.sha256` together. Keep the verification output with the
release notes.
