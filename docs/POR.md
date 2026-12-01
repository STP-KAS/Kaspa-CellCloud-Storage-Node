# Sampled proof of retrievability

A retention proof re-reads every cell and signs a count. A **PoR sample** reads a
small set of cells chosen by the challenge and proves each one with a Merkle path.
It is stronger than a signed count and cheaper than re-reading a whole publication.

## How it works

1. The app creates a random 32-byte `nonce`.
2. Both sides derive four cell indices with
   `sha256("cellcloud-por-v1\n" + nonce + "\n" + manifestId + "\n" + counter)`.
   The node cannot choose easy cells.
3. The node reads each selected cell from disk, checks its SHA-256 and returns the
   bytes together with the Merkle proof for the cell and the proof for its stripe.
4. The app hashes the bytes, verifies both proofs against the publication Merkle
   root, and verifies the signed receipt.

The receipt commits to the nonce, manifest, transaction, Merkle root, read time,
cell count and the sampled indices and digests. It is signed by the node key and
expires after two minutes.

## What it proves

- The node could read the sampled cells at the stated time.
- The cells belong to the publication's Merkle root.
- The response was produced by the node that signed it.

## What it does not prove

- That every cell is present or readable.
- That the node will keep the data available later.
- That the node is independent from other nodes or operators.
- That a reward will be paid.

Four samples per challenge cover a small fraction of a publication. Repeating
challenges over time increases coverage but does not become a formal audit.

## Scheduled checks

`peer/por-monitor.mjs` runs the same challenge against configured nodes and
writes a JSONL ledger. See [POR_MONITOR.md](POR_MONITOR.md).

## Limits

- Complete nodes only. A placement node answers retention receipts but returns
  `POR_PARTIAL_STORAGE` for a full-publication sample.
- Eight PoR requests per connection. Each response carries four 128 KiB cells.
- No background scheduler yet. The app checks on request, and the rewards planner
  verifies exported receipts.
