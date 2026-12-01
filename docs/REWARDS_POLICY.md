# Reward eligibility policy

A policy is a small JSON file that the planner applies to verified proofs. It is
public and hashable. **No policy moves funds.** The pilot has no escrow, no
automatic payout and no active reward program.

## Example

```json
{
  "version": 1,
  "network": "testnet-10",
  "windowHours": 24,
  "minProofs": 24,
  "maxProofsPerNode": 288,
  "poolSompi": "100000000"
}
```

| Field | Meaning |
| --- | --- |
| `windowHours` | Only proofs with `checkedAt` inside this window count |
| `minProofs` | A node needs at least this many verified proofs to be eligible |
| `maxProofsPerNode` | Weight cap; extra proofs do not increase the share |
| `minPayoutBalanceSompi` | Optional minimum balance each payout address must hold at verification |
| `poolSompi` | Optional pool used when `--pool` is omitted |

## Plan

```sh
node peer/rewards.mjs --ledger por-ledger.jsonl --policy rewards-policy.json
```

The output includes the policy fields and `policy.hash`, the SHA-256 of the
canonical policy JSON. Publish the policy file and its hash before asking anyone
to rely on a plan. The planner verifies every receipt and rejects:

- invalid signatures or bindings;
- receipts from another network;
- duplicates and receipts outside the window;
- nodes below `minProofs` (listed in `excluded`).

Shares are proportional to `min(proofs, maxProofsPerNode)`. The integer division
remainder stays undistributed and is reported.

## Distribution

A plan is not a payment. The pilot's payout path is a public distributor that
publishes a distribution manifest and the transaction IDs. Operators sign the
payout address with the node key; anyone can verify the result. See
[DISTRIBUTION.md](DISTRIBUTION.md). There is no escrow or covenant.

## Why this is not enough

- A node can run many identities. The policy does not stop Sybil.
- Four sampled cells per challenge are not a full audit.
- A plan is not a transaction. Someone still has to publish rules, hold the pool
  and send KAS, or a covenant has to enforce the release.
- Do not advertise income, a rate or permanent retention.

Before any real payout, publish the policy, the eligible set, the plan and the
transaction IDs, and keep a dispute window.
