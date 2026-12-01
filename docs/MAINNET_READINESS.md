# Mainnet readiness

`peer/mainnet-readiness.mjs` prints the current gate. It never enables mainnet.

```sh
node peer/mainnet-readiness.mjs
```

The report has three parts:

- `codeReady`: local invariants pass.
- `mainnetPayments`: always `false` in this pilot.
- `blockers`: what still prevents a mainnet launch.

## Code checks

| Check | Meaning |
| --- | --- |
| `mainnet-payments-disabled` | `paymentsEnabled` is false |
| `mainnet-pool-unset` | No mainnet pool address is configured |
| `mainnet-payment-gate` | `requirePaymentNetwork('mainnet')` throws |
| `source-manifest-mainnet-disabled` | The source manifest says `mainnetPayments:false` |
| `doc:*` | The operator, audit, distribution, policy, round and PoR docs exist |

## Blockers

| Blocker | Status | Why |
| --- | --- | --- |
| Independent security audit | open | No third-party review |
| Reproducible build | partial | Two local builds match bit-for-bit; an independent path/toolchain rebuild is pending |
| Authenticode signing | open | Windows shows an unknown publisher |
| Sybil resistance | partial | Unique addresses and a minimum balance raise cost only |
| Escrow or distributor | partial | Public distributor and verifier, but funds stay custodial |
| Abuse response | open | No published response time or legal process |
| Mainnet payment review | open | RPC, fees, custody and incident response are unreviewed |

`ready` is always `false`. Closing a blocker is a policy and engineering decision,
not a flag in this script.

## Guard

CI runs `pnpm mainnet-readiness` on every push, so a change that enables mainnet
or removes the payment gate fails the node checks. The app also forces Testnet-10:
a link with `network=mainnet` stays on Testnet-10 and shows a notice. A mainnet
wallet can be inspected, but it cannot sign or publish.

## Enabling mainnet

Do not change `paymentsEnabled`, the pool address or the app network until every
blocker is closed. The change must be a reviewed commit with a new release, a new
audit report and a rollback plan. This document is not that change.
