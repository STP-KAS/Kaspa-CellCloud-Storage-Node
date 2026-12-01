# Running a Testnet-10 round

A round bundles the policy, plan, signed payout addresses, distribution manifest
and verification report for one payout window.

## Prerequisites

1. A monitor ledger with enough valid PoR proofs for the policy.
2. A policy file, for example `rewards-policy.json`.
3. One payout attestation per eligible node, created on the node machine:

   ```sh
   node peer/payout.mjs --config cellcloud-node.json --address kaspatest:... > node-a.json
   ```

4. A funded Testnet-10 distribution wallet. **The repository never stores its key.**

## Prepare

```sh
node peer/rewards.mjs --ledger por-ledger.jsonl --policy rewards-policy.json > plan.json

node peer/round.mjs prepare \
  --plan plan.json \
  --policy rewards-policy.json \
  --attestation node-a.json \
  --attestation node-b.json \
  --pool kaspatest:... \
  --out rounds/2026-12-01
```

The command verifies the plan, the policy, every attestation and the total, then
writes:

- `plan.json`
- `policy.json`
- `attestations/<nodeId>.json`
- `distribution.json` with `txId: null`
- `preflight.json` with the round ID and hashes
- `README.md`

No funds move. The distribution wallet is still external.

## Send and verify

Fund the pool address, send one payout per manifest line, fill each `txId`, then:

```sh
node peer/round.mjs verify --dir rounds/2026-12-01 --write
```

This uses the public Testnet-10 indexer by default and writes `report.json`.
`node peer/round.mjs status --dir rounds/2026-12-01` prints the same report without
writing it.

Publish the directory contents, the policy and the report, then keep a dispute
window.

## Blockers

- A funded Testnet-10 wallet and its owner are required to send the KAS.
- Sybil resistance is not implemented; one machine can run many nodes.
- The indexer is a third party and is trusted for inclusion and amounts.
- A round is not escrow, a covenant or a guarantee of future rounds.
