# Public distribution

This is the pilot's payout path: a **public distributor** publishes a plan, a
distribution manifest and the transaction IDs. Anyone can verify the result.
There is no escrow and the distributor still holds the funds.

## 1. Operator signs a payout address

The node key signs the address that should receive rewards:

```sh
node peer/payout.mjs --config cellcloud-node.json --address kaspatest:... --days 90
```

The output is an attestation with the node identity, address and expiry. Keep the
identity file private; the attestation itself is public. A payout address cannot
be redirected without the node key.

## 2. Build the distribution

After the planner produces `plan.json`:

```sh
node peer/distribution.mjs build \
  --plan plan.json \
  --attestation node-a.json \
  --attestation node-b.json \
  --pool kaspatest:... \
  --out distribution.json
```

The builder:

- requires an attestation for every node in the plan;
- rejects two nodes sharing one address;
- checks that the payouts sum to `distributedSompi`;
- writes `txId: null` for every payout.

The distributor then sends the KAS and fills each `txId`.

## 3. Verify

```sh
node peer/distribution.mjs verify \
  --plan plan.json \
  --distribution distribution.json \
  --api https://your-testnet-10-indexer
```

The verifier checks:

- the plan and policy hash;
- every payout amount against the plan;
- every payout address against its signed attestation;
- every transaction is accepted and pays the exact amount to the address.

It prints a report and exits non-zero if anything is pending or invalid.

## 4. Reserves

```sh
node peer/distribution.mjs reserves --address kaspatest:... --api https://your-testnet-10-indexer
```

This is a live balance observation, not a historical proof of reserves. The
public `api.kaspa.org` indexer is mainnet-only; Testnet-10 needs a compatible
indexer. The command refuses the default API on Testnet-10.

## What this is not

- Not an escrow or a covenant. The distributor can refuse to pay.
- Not a guarantee of a reward, a rate or permanent retention.
- Not Sybil-resistant. A machine can run many node identities.
- Not a substitute for an independent audit.

Before relying on a distribution, publish the policy, the plan, the distribution,
the transaction IDs and the verification report, and keep a dispute window.
