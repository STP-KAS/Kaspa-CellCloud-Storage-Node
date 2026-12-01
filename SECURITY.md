# Security policy

## Scope

This repository contains the Kaspa CellCloud storage node, P2P protocol, Windows
installer and optional k@sMail integration. Mainnet is disabled.

## Operator security

Start with Testnet-10 and non-essential test files. This is an experimental
storage runtime, without an independent production security audit.

- The node never needs your wallet seed or private spending key. It creates
  a separate storage identity on first start. Keep that identity and upload
  token private; share only the public endpoint and `nodeId`.
- Exact browser origins are an isolation rule, not authentication. Uploads
  additionally require the operator's grant or a wallet-signed public
  admission. Public network enrolment and trustless operator rewards are not
  implemented.
- Use valid TLS for remote transport, explicit origins, pinned identities,
  storage quotas and an unprivileged operating-system account.
- Public uploads are opt-in. Keep them off until you are ready to host public
  content. Use quotas and `blockedAuthors` to refuse future uploads from
  specific author keys.
- To take down one publication, stop the node and run
  `node bin/cellcloud-node.mjs remove --config FILE --manifest ID`. The tombstone
  blocks replication and re-upload of the same manifest; it does not delete
  copies on other nodes or backups.
- Do not expose the data directory as static HTTP content or commit it.
  Review `.gitignore` and use a private configuration directory.
- Backups are not encrypted by the folder format. Store encrypted backups
  independently, and test restoration. Restored pending receipts cannot start
  another payment automatically.
- A second process must not share a live data directory. Remove a stale lock
  only after verifying the owning process has stopped.
- Node startup and `doctor` do not submit transactions. Any real wallet
  signature and explicit payment approval belongs to the user in the dApp.

The node can identify Mainnet but cannot accept Mainnet uploads/payments.
Do not bypass that protection by changing address prefixes or pool settings.

## Reporting a vulnerability

Use a private GitHub security advisory:

<https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/security/advisories/new>

Do not open a public issue with exploit details, private keys, upload tokens,
seeds, node identities or user data. Include the affected component, a minimal
reproduction, the impact and the version or commit.

This is a volunteer pilot. Reports are handled on a best-effort basis; there is no
bug bounty or guaranteed response time.

## Abuse and content

Operators are responsible for the content they accept. Report illegal or harmful
content with the `[Abuse]` issue form:

<https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/issues/new?template=abuse.yml>

The app's acceptable-use policy is at
<https://github.com/bananaishere/kaspacellcloud/blob/main/docs/ACCEPTABLE_USE.md>
and the security model at
<https://github.com/bananaishere/kaspacellcloud/blob/main/docs/SECURITY_MODEL.md>.

There is no automatic payment to operators and no guaranteed retention.
