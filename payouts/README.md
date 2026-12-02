# Signed payout registry

Each file in this directory is a signed payout-address attestation for one node:

```text
payouts/<nodeId>.json
```

The file is the JSON produced by `node peer/payout.mjs`. It contains the node ID,
public key, Testnet-10 address, issue/expiry times and signature. It never
contains a private key or seed.

Adding a file does not create a payment obligation. A round only pays nodes that
also have valid PoR proofs and pass the published policy.

See [docs/PAYOUTS.md](../docs/PAYOUTS.md) and
[docs/ROUND.md](../docs/ROUND.md).
