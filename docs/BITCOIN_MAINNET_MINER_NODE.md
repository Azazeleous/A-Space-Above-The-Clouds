# Bitcoin Mainnet Miner-Node Integration

## Scope

This integration adds an authenticated Bitcoin Core node control plane to A Space Above The Clouds / Nexus Forensic Studio.

The Forensics Lab browser runtime remains a sandboxed analysis environment. Its Crostini, Jetson, and Colab profiles are browser/WASM profiles, not a host operating system with access to a local bitcoind process. Therefore the real Bitcoin Core process and the Nexus worker agent must run together on a separate machine that owns the Bitcoin Core data directory. The Studio is the authenticated control plane and forensic review surface.

## First milestone: live mainnet template audit

The first permitted operation is mainnet_template_audit:

1. The signed-in Firebase identity must match MINER_OPERATOR_EMAILS or MINER_OPERATOR_UIDS.
2. The worker agent authenticates to the control plane with timestamped HMAC-SHA256 requests and replay-protected nonces.
3. The worker talks to Bitcoin Core only through loopback RPC and the local cookie file.
4. The worker checks getblockchaininfo, getnetworkinfo, and getblocktemplate with the segwit rule.
5. Every GBT transaction's stripped txid and full wtxid are recomputed from the raw transaction bytes.
6. The BIP34 coinbase is reconstructed using the template height, coinbase value, flags, extranonce, and the configured mainnet P2SH payout script.
7. The BIP141 witness merkle root and commitment are independently reconstructed and compared with the template commitment.
8. The complete transaction merkle root and exact 80-byte Bitcoin header are serialized using the vendored CRYPTIC consensus helpers.
9. Compact bits are decoded and compared with the advertised target and mainnet proof-of-work limit; the zero-nonce header hash is recorded but is not treated as a candidate proof.
10. The worker checks mainnet chain identity, synchronization, template fields, dependencies, and duplicate txids.
11. A hash-chained JSONL receipt is fsynced locally on the node.
12. A redacted summary (no raw transactions, RPC cookie, wallet material, or private keys) is sent back to the Studio.

This milestone does NOT scan nonces, construct a candidate block, submit a block, unlock a wallet, or access wallet keys. A passing result is evidence of a live mainnet template audit, not evidence of a mined or accepted block.

## Control-plane configuration

Configure these server-side secrets in the deployed Studio environment:

- MINER_OPERATOR_EMAILS: comma-separated exact Firebase sign-in email(s) allowed to operate the miner view.
- MINER_OPERATOR_UIDS: optional comma-separated Firebase UID allowlist. At least one allowlist must be configured.
- MINER_AGENT_HMAC_SECRET: a random secret of at least 32 characters. Configure the same value on the worker node. Never commit it or place it in browser code.

The app's Firebase applet configuration must be available to the server so it can verify Firebase ID tokens. The worker-agent HMAC secret is independent of Gemini, GitHub, Google Drive, and Bitcoin RPC credentials.

Generate a secret locally, for example:

    python -c "import secrets; print(secrets.token_urlsafe(48))"

## Worker-node requirements

- A fully synchronized Bitcoin Core mainnet node.
- Bitcoin Core RPC enabled locally (server=1).
- The Bitcoin Core cookie file readable by the same OS user running the agent.
- Python 3.10 or newer.
- Network access from the worker to the deployed Studio over HTTPS.
- No public RPC listener is required or permitted by the agent.

The agent refuses non-loopback Bitcoin RPC endpoints. It defaults to http://127.0.0.1:8332 and the standard cookie path. Set BITCOIN_COOKIE_FILE when the data directory is non-standard.

## Worker-node environment

Set these variables in the worker's shell or protected service environment:

    export NEXUS_MINER_CONTROL_URL="https://YOUR-DEPLOYED-STUDIO-URL"
    export NEXUS_MINER_AGENT_HMAC_SECRET="THE-SAME-SECRET-AS-THE-SERVER"
    export NEXUS_MINER_NODE_ID="gaia-mainnet-node-01"
    export BITCOIN_RPC_URL="http://127.0.0.1:8332"
    export BITCOIN_COOKIE_FILE="$HOME/.bitcoin/.cookie"

Run the worker from the repository checkout:

    python3 miner-node/nexus_bitcoin_core_agent.py

For a single heartbeat/poll cycle:

    python3 miner-node/nexus_bitcoin_core_agent.py --once

The worker polls for jobs, so leave it running while using the Studio's Bitcoin Miner Node tab. Click Run Mainnet Audit only after the worker reports Connected.

## Receipt ledger

Default local path:

    ~/.nexus/miner/mainnet-audit-receipts.jsonl

Override with NEXUS_MINER_RECEIPT_PATH. Each entry includes the predecessor hash and record hash. The agent verifies the entire existing chain before appending and refuses to continue if a prior entry is malformed or tampered with. The local receipt ledger is the durable evidence record for this first milestone.

The Studio currently keeps its job queue and latest heartbeat in process memory. A server restart or multi-instance deployment can lose transient control-plane state; the worker's local receipt remains intact. A later persistence step should move job state and telemetry into the project's durable Firestore/IRDatabase layer before enabling continuous mining operations. For this first integration, deploy the control plane as a single application instance so the in-memory job queue, heartbeat, and replay-nonce cache share one process. Do not scale out the control plane until those records are moved to shared durable storage.

## Consensus helper provenance

The worker imports the canonical Bitcoin header, compact-target, Merkle-root, and SHA256d lane-scanner helpers vendored from Azazeleous/CRYPTIC, branch feat/thermodynamic-bitcoin-receipts, source commit df3cfe7a1605cc26f76213cd0759b293c2de7d43. Source blob IDs: bitcoin_receipt.py 1ff204ff7566b66d178f9aeaa0e562b5755d56e4; sha256d.py 8ec2c8c86450bdfbb91463e50fc003889d805990. The scanner is present for the next gated stage but is not called by this audit-only agent.

## Evidence classification

- IMPLEMENTED: authenticated operator routes, HMAC-authenticated worker routes, dashboard, loopback-only Core RPC client, mainnet template audit, transaction ID checks, target checks, local hash-chained receipts.
- NOT YET VERIFIED: deployed app secrets, real worker enrollment, real Bitcoin Core RPC connectivity, live mainnet template result.
- DISABLED: nonce scanning, candidate block construction, submitblock, wallet access.

Do not label the system mainnet-validated until a real synchronized node has completed the audit and its receipt has been independently checked.
