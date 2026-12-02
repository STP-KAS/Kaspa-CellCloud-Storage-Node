# Banana round from the new pool — 2026-12-02

Second public Testnet-10 round, funded by the new storage pool.

| Field | Value |
| --- | --- |
| Network | `testnet-10` |
| Node | `f311a58993c61c32bcb89fb6154cd2c3d806b072e768fcd7d938c681744fe12a` |
| Provider | `wss://cellcloud-banana.duckdns.org/peer` |
| PoR proofs | 2 (420 and 600 cells) |
| Policy | 24 h window, minimum 2 proofs, 288-proof cap |
| Pool | `kaspatest:qq33w2hqc6te7t90vry9n2l4lylz8ktpp96tvn806hqccxjusgnzzdp9l4z38` |
| Payout | `kaspatest:qq4rqeh3dfex69687lcyddad0cltns97y920z0een9gsn6d8vn89zwj63wtmg` |
| Amount | 100 tKAS (`10000000000` sompi) |
| Transaction | `64758ba97aa64a786e15528e9ff65765262440ad20bb8fcfa8afda6610c130fe` |
| Accepting block | `70512d789305cc2cfc2fa9cf0b7c0ff3838a3bb1dee88a30d52c0c5771d59963` |
| Verification | `ok: true`, `paidSompi: 10000000000`, `sourceFromPool: true` |

## Verify

```sh
node peer/round.mjs verify --dir rounds/banana-2026-12-newpool
```

`payouts.csv` is the manual payment sheet. `report.json` is the on-chain
verification.

## Limits

- tKAS has no monetary value.
- This round paid 100 tKAS from the current Testnet-10 pool.
- The distributor is custodial; a round can be delayed or refused.
- 100 tKAS is a pilot amount, not a rate or a promise of future rounds.
