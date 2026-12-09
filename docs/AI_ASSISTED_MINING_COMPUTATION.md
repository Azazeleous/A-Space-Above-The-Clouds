# AI-assisted mining computation policy

## Role of AI

AI is an active optimization assistant in the miner instance. It may propose bounded changes to worker count, nonce-lane chunk size, scheduling cadence and target chunk duration, and resource allocation based on measured CPU load, available memory, temperature, battery state, and observed hash rate.

The deterministic AdaptiveMiningPolicy validates each proposal. It clamps worker count to the local CPU budget, reserves host capacity when possible, throttles under high CPU load, and pauses when thermal, memory, or battery guardrails are crossed.

The canonical scanner consumes the validated schedule through scan_nonce_lanes_adaptive. A policy decision is included in the scan statistics for subsequent forensic receipt capture.

## Immutable consensus boundary

AI and the adaptive policy cannot change the 80-byte Bitcoin block header, previous block hash, version, Merkle root, timestamp, compact bits, target derived from bits, nonce-window boundaries, SHA256d calculation, candidate verification, or Bitcoin Core block validation.

validate_ai_mining_advice rejects consensus-affecting fields. The adaptive scanner reports consensus_parameters_changed=false.

A model recommendation is not a proof of work. Every candidate must still be independently recomputed and compared against the exact target, and any completed block must be validated by Bitcoin Core.

## Use of the supplied mathematical implementation

The uploaded source contains secp256k1 point arithmetic, a custom ring-commitment construction, CRT residue reconstruction, and Lagrange interpolation.

| Supplied mechanism | Permitted use | Not permitted |
|---|---|---|
| CRT | Diagnostic reconstruction of residue constraints and deterministic worker-allocation audits | Claiming a faster SHA256d search or changing nonce ownership without a separately verified scheduler |
| Lagrange interpolation | Experimental reconstruction of non-secret telemetry/model parameters in a separately specified protocol | Reconstructing wallet keys, signing secrets, or mining credentials |
| secp256k1 arithmetic | Offline mathematical test vectors and independent curve-arithmetic review | Wallet signing or operator authentication using the custom implementation |
| Ring commitment | Research-only protocol analysis after independent cryptographic review | Production authentication, authorization, payout control, or consensus validation |
| Bidirectional checksum | Diagnostic consistency check only | Treating forward/reverse sum equality as an independent cryptographic security proof |

The supplied hash_to_point is implemented as a hash-derived scalar multiplied by the generator; it is not a standardized hash-to-curve suite. The bidirectional sums compare values in opposite iteration orders, which are commutative and therefore do not add an independent security property. The code also needs stronger input validation, canonical encodings, exceptional-point handling, and independent cryptographic review before any security-sensitive use.

## Current status

- Implemented: deterministic bounded AI-advisory resource policy.
- Implemented: actual integration with the canonical four-lane SHA256d scanner.
- Implemented: thermal, memory, battery, CPU-load guardrails and pause state.
- Implemented: rejection of AI advice attempting to change consensus fields.
- Tested: deterministic unit tests, including scanner integration and safety pauses.
- Not enabled in the mainnet audit worker yet: nonce scanning remains a separate gated operation until a live node/template audit has passed and an operator explicitly enables mining.

The supplied CRT, Lagrange, and ring-commitment code is not represented as a Bitcoin mining accelerator. It is retained as a research input with a clear trust boundary.