# Library Research Capture — Metadata Envelope & Android Image Search

- Repository: machackabook/ideal-enigma
- Research branch: research/library-word-by-word-20261218
- Captured: 2026-12-18
- Scope: ChatGPT Library search, source inspection, and screenshot supplied in this conversation.
- Evidence status: L1 located / L2 screenshot hashed / L3 source text inspected where noted. Not a claim of production verification or legal ownership.

## A. Source findings

### A1. Canonical metadata source
Library file: `ADAM_CANONICAL_DOCUMENTATION_v1.0.md` (Library citation ref: `turn22file0`).
Relevant sections: §9 ADAM Evidence Pipeline; §10 Evidence Levels; §11 Production Promotion Gate; §12 Canonical Metadata Envelope; §13 IP / Co-Formation Rules; §14 Microsoft Tracking / External Provider Provenance.

The document says the canonical event envelope has the following domains and fields. Descriptions below are explanatory glosses; field names are transcribed from the source.

### A2. Field-by-field register

**Identity**
- `event_id` — identifier of this event.
- `schema_version` — schema version used to interpret the record.
- `tenant_id` — tenant/workspace scope.
- `actor_id` — actor identifier.
- `actor_type` — actor category.
- `session_id` — session correlation identifier.

**Time**
- `timestamp_utc` — UTC event timestamp.
- `monotonic_ns` — monotonic clock value in nanoseconds.
- `watch_direction` — watch traversal direction.
- `watch_degree` — watch degree/index.
- `hamiltonian_slot` — associated logical watch slot.

**Origin**
- `nexus_origin` — canonical project origin; source specifies `0.0.0` and clarifies this is not the Internet route `0.0.0.0`.
- `source_system` — originating system.
- `source_artifact_id` — originating artifact identifier.
- `source_uri` — source locator.
- `source_commit` — source-control commit reference.

**Action**
- `module` — responsible module.
- `action` — action performed/requested.
- `capability` — capability required.
- `authorization_id` — authorization record identifier.
- `approval_id` — approval record identifier.

**Payload Integrity**
- `payload_sha256` — SHA-256 digest of payload.
- `input_sha256` — SHA-256 digest of input.
- `output_sha256` — SHA-256 digest of output.
- `artifact_sha256` — SHA-256 digest of artifact bytes.
- `normalized_sha256` — SHA-256 digest of normalized representation; normalization must be defined.

**Chain**
- `parent_event_hash` — parent/prior event hash.
- `event_hash` — hash of this event.
- `ledger_sequence` — sequence number in the ledger.

**Runtime**
- `environment_fingerprint` — execution-environment fingerprint.
- `device_id` — device identifier.
- `node_class` — node classification.
- `runtime_version` — runtime version.
- `network_state` — observed network state.

**Evidence**
- `evidence_level` — evidence maturity level; source defines L0–L5.
- `evidence_refs` — references to evidence.
- `verification_status` — verification result/status.
- `verifier` — verifier identity/tool.
- `test_definition_sha256` — SHA-256 of test definition.
- `exit_code` — process exit status.
- `stdout_sha256` — SHA-256 of stdout capture.
- `stderr_sha256` — SHA-256 of stderr capture.

**Risk**
- `risk` — risk classification.
- `risk_reason` — reason for risk classification.
- `policy_decision` — policy decision.
- `remedy_id` — remedy/remediation identifier.

**IP / Provenance**
- `formation_mode` — formation method.
- `claimed_creator` — claimed creator identity (not inherently verified).
- `contributors` — contributor identities and roles.
- `rights_basis` — stated basis for rights.
- `license` — license/terms reference.
- `third_party_components` — third-party components.
- `ip_status` — IP status; source vocabulary: `VERIFIED`, `PROBABLE`, `CLAIMED`, `UNRESOLVED`, `THIRD_PARTY`, `NOT_CANDIDATE`.
- `ip_categories` — IP categories.
- `ownership_evidence_refs` — ownership-evidence references. Source expressly cautions that provenance evidence alone does not establish legal ownership.

**Provider Tracking**
- `provider` — external provider.
- `service` — provider service/product.
- `provider_version` — provider version.
- `model` — model identifier.
- `request_id_hash` — hashed request identifier.
- `usage` — usage record/metrics.
- `attribution_required` — attribution requirement indicator.

**Privacy**
- `data_classification` — data sensitivity/classification.
- `consent_basis` — basis for consent/processing.
- `retention_class` — retention category.
- `redaction_state` — redaction status/state.

### A3. Related source rules
- Evidence lifecycle (§9): DISCOVER → QUARANTINE → OBSERVE → NORMALIZE → CLASSIFY → HASH → PROVENANCE → VERIFY → FINGERPRINT → LOOKUP_REMEDY → AUTHORIZE → APPLY_REMEDY → REVERIFY → PROMOTE → LEDGER_COMMIT → PUBLISH/ACTIVATE.
- Evidence levels (§10): L0 declared/claimed; L1 located/indexed; L2 hashed/fingerprinted; L3 structure/content verified; L4 executable/runtime verified; L5 production promoted with authorization, reproducible evidence, and ledger receipt.
- Production gate (§11): SOURCE_VALID, HASH_VALID, PROVENANCE_VALID, DEPENDENCIES_RESOLVED, EXECUTION_VALID, SECURITY_VALID, AUTHORIZATION_VALID, REPRODUCIBLE, LEDGER_COMMITTED; OFFLINE_VALID where offline operation is required.
- IP/co-formation (§13): contributor roles and formation modes are recorded separately; AI/service involvement is provenance, not automatic legal ownership.
- Provider provenance (§14): record provider/product/version/source/date/role/terms/attribution and derived artifacts; never publish secrets.

### A4. Independent ledger implementation found in Library
Library file: `nexus_collective_forge_v7.py` (ref: `turn22file8`), 144 lines inspected in the search result. It implements:
- canonical JSON serialization with sorted keys and compact separators;
- SHA-256 event digest with domain prefix `NEXUS-COLLECTIVE-V7\n`;
- sequence number, timestamp, event type, payload, and previous hash in each event;
- SQLite WAL and synchronous FULL;
- append-only UPDATE/DELETE triggers;
- full-chain verification and file SHA-256 anchors;
- JSONL export after verification.
This is source-code evidence, not proof that a deployed ledger is currently running.

## B. Android image-reference search

### B1. Individual and combined Library search terms
Searched as exact/individual or combined terms:
- `YUV_420_888`
- `ImageUtils`
- `imageToBitmap`
- `rowStride`
- `pixelStride`
- `ByteBuffer`
- `android.media.Image`
- `Image.Plane`
- `planes[0]`
- `planes[1]`
- `planes[2]`
- `Y plane`
- `U plane`
- `V plane`
- `width`
- `height`
- `cropRect`
- `ImageFormat`
- `Bitmap`
- `RGB`
- `NV21`
- `I420`
- `YUV`
- `CGBOS`

Result: the searches did not locate a Library artifact containing a confirmed, complete `YUV_420_888` to Bitmap conversion implementation with all three planes and stride handling. This is a negative search result within the searches performed, not proof that no such artifact exists anywhere in the Library.

### B2. Related GitHub references inspected
- `machackabook/termux-packages`, `packages/libandroid-stub/libmediandk-wrapper.c`: related native Android media API wrappers include AImage plane count, pixel stride, and row stride accessors. This is API evidence, not the requested conversion routine.
- `machackabook/bluetooth-thermal-printer`, `BitmapTest/app/src/main/java/com/example/bitmaptest/ImageDisposeUtil.java` and `data_bean.md`: bitmap/image-related material was inspected; the inspected code did not establish the requested YUV_420_888 plane conversion.
- `AndroidManifest_v3.1.xml` in `RETROACTIVE_INLINE_SOURCE_LEDGER.md` (Library ref: `turn23file6`): manifest source; no image conversion routine in the inspected manifest excerpt.

## C. Screenshot evidence supplied in this conversation

- Uploaded filename: `1797578219686.jpeg`
- SHA-256: `e4802a92068a0e675e3b1c95314fab9fe9bc609532ec371b0b46b61a95a76319`
- Size: 50,296 bytes
- Visible source names: `Stagehand Browser Control Adapter.pdf` and `NEXUS_LOCK_GUARDIAN_HUEDRIFT (1).html` (each appears twice in the screenshot's source list).
- Visible adjacent project instructions mention a Replit control-plane, an Android glass app, conversion of a MobileNet-V2 TF2 asset to `.tflite` under `assets/models/`, an optional `/api/stagehand` endpoint, and UI items labelled Capture toggle UI and Vision status pane.
- The screenshot establishes that these names/text are visible in the supplied image. It does not provide the contents of the PDF or HTML, nor establish that those files are present in the Library.

## D. Source register and limitations

1. `ADAM_CANONICAL_DOCUMENTATION_v1.0.md` — Library ref `turn22file0`; §9–§14 read; metadata fields transcribed above.
2. `nexus_collective_forge_v7.py` — Library ref `turn22file8`; source text inspected; local append-only hash-chain design.
3. `RETROACTIVE_INLINE_SOURCE_LEDGER.md` — Library ref `turn23file6`; lines 1–120 inspected; Android manifest/kernel packaging excerpt.
4. `AndroidManifest_v3.1.xml` — Library ref `turn23file1`; full source read; manifest only.
5. `machackabook/termux-packages/packages/libandroid-stub/libmediandk-wrapper.c` — related GitHub API wrappers; not a conversion implementation.
6. `machackabook/bluetooth-thermal-printer` — related bitmap/image source inspected; not confirmed as YUV conversion.
7. Screenshot `1797578219686.jpeg` — SHA-256 recorded above; user-supplied visual source.

Unresolved: retrieve and inspect the actual PDF and HTML named in the screenshot, and continue Library search for the exact Android conversion source. Do not mark these as found until the files themselves are located and read.
