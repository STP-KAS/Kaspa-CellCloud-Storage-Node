# Public distribution

This is the pilot's payout path: a **public distributor** publishes a plan, a
distribution manifest and the transaction IDs. Anyone can verify the result.
There is no escrow and the distributor still holds the funds.

For the full round workflow, see [ROUND.md](ROUND.md).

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
  --distribution distribution.json
```

Testnet-10 uses `https://api-tn10.kaspa.org` by default; mainnet uses
`https://api.kaspa.org`. Pass `--api URL` to use another compatible indexer.

The verifier checks:

- the plan and policy hash;
- every payout amount against the plan;
- every payout address against its signed attestation;
- every transaction is accepted and pays the exact amount to the address;
- every payout transaction has at least one input from the distribution pool
  address, so the report also proves the source of funds;
- when the policy sets `minPayoutBalanceSompi`, every payout address holds at
  least that balance at verification time.

It prints a report and exits non-zero if anything is pending or invalid.

## 4. Reserves

```sh
node peer/distribution.mjs reserves --address kaspatest:...
```

This is a live balance observation, not a historical proof of reserves. It uses
the same default indexer as `verify` and accepts `--api URL` for another one. The
indexer is a third-party service; if it is unavailable, the command fails instead
of guessing a balance.

## What this is not

- Not an escrow or a covenant. The distributor can refuse to pay.
- Not a guarantee of a reward, a rate or permanent retention.
- Not Sybil-resistant. A machine can run many node identities.
- A minimum payout balance is not a locked bond; it can be moved after the check.
- Not a substitute for an independent audit.
- The public indexer is trusted for transaction inclusion and amounts; compare it
  with a node or a second indexer when the amount matters. Source-of-funds checks
  resolve the previous transaction of every input through the same indexer.

Before relying on a distribution, publish the policy, the plan, the distribution,
the transaction IDs and the verification report, and keep a dispute window.
