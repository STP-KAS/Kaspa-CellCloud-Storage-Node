# Round cycle

`scripts/round-cycle.mjs` runs the data side of a reward round:

1. runs the PoR monitor (optional);
2. builds a plan from the ledger and the published policy;
3. finds signed payout attestations in `payouts/`;
4. prepares a round with the pool address;
5. exports `payouts.csv` for the manual send.

It **never sends funds**. The pool wallet remains under the distributor's control.

## Configuration

```json
{
  "version": 1,
  "network": "testnet-10",
  "monitorConfig": "por-monitor.json",
  "ledger": "por-ledger.jsonl",
  "policy": "rewards-policy.json",
  "payouts": "payouts",
  "poolAddress": "kaspatest:qq33w2hqc6te7t90vry9n2l4lylz8ktpp96tvn806hqccxjusgnzzdp9l4z38",
  "rounds": "rounds",
  "roundId": "2026-12-09"
}
```

`roundId` is optional; the date is used when it is absent. An existing directory
gets a numeric suffix instead of being overwritten.

## Run

```sh
node scripts/round-cycle.mjs --config round-cycle.json
node scripts/round-cycle.mjs --config round-cycle.json --no-monitor
```

`--no-monitor` uses the existing ledger. The command prints JSON and exits
non-zero if the plan has nodes without a valid payout attestation.

## Schedule

Windows Task Scheduler, every Monday at 09:00:

```text
Program:   C:\Program Files\nodejs\node.exe
Arguments: C:\path\to\kaspa-cellcloud-node\scripts\round-cycle.mjs --config C:\path\to\round-cycle.json
Start in:  C:\path\to\kaspa-cellcloud-node
```

Or use the helper, which previews the command first and only registers the task
with `-Register`:

```powershell
.\scripts\schedule-round-cycle.ps1 -Config .local\round-banana\round-cycle.json
.\scripts\schedule-round-cycle.ps1 -Config .local\round-banana\round-cycle.json -Register
```

It writes `.local/round-cycle-run.cmd` and appends output to
`.local/round-cycle.log`.


Linux/macOS cron:

```cron
0 9 * * 1 cd /path/to/kaspa-cellcloud-node && node scripts/round-cycle.mjs --config round-cycle.json
```

The scheduler only writes the round files. A human or a separately reviewed
distributor sends the KAS and runs `mark-paid`.

## Missing attestations

If a node has valid PoR proofs but no `payouts/<nodeId>.json`, the command stops
with `missing-attestations` and does not create a partial distribution. Add the
signed attestation, then run the cycle again.

## Safety

- The pool key is never read by this script.
- tKAS has no monetary value.
- A round is not a promise of future payment, retention or income.
