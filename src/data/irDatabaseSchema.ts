import { ErdRelationship, ErdTable } from '../types/forensics';

/**
 * Proposed Reference Telemetry Schema for IRDatabase.
 * Classified as PROPOSED until historical .db / .sqlite / .sql artifacts
 * are ingested read-only via the Forensic Evidence Scanner.
 * All PII and credential fields are explicitly marked for redaction.
 */
export const IRDATABASE_REFERENCE_TABLES: ErdTable[] = [
  {
    id: 'nodes',
    name: 'nodes',
    cluster: 'topology',
    evidenceClass: 'PROPOSED',
    summary:
      'Logical host environments participating in Nexus / Sovereign Link synchronization and telemetry reporting.',
    telemetryRole:
      'Root topology entity anchoring device attachments, sync endpoints, memory origins, snapshots, and emitted events.',
    x: 40,
    y: 40,
    width: 320,
    columns: [
      {
        name: 'node_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Stable UUID or canonical node identifier (e.g. host role key).',
      },
      {
        name: 'node_label',
        dataType: 'TEXT',
        indexed: true,
        description: 'Non-sensitive environment label (e.g. workstation, mobile, container).',
      },
      {
        name: 'os_family',
        dataType: 'TEXT',
        description: 'Operating system family (Linux, Android/Termux, ChromeOS/Penguin, Windows).',
      },
      {
        name: 'architecture',
        dataType: 'TEXT',
        description: 'CPU ISA classification (x86_64, arm64).',
      },
      {
        name: 'trust_state',
        dataType: 'TEXT',
        indexed: true,
        description: 'Verification status of host identity (unverified, verified, revoked).',
      },
      {
        name: 'host_key_sha256',
        dataType: 'CHAR(64)',
        description: 'SHA-256 fingerprint of host public key; private key material never stored.',
      },
      {
        name: 'auth_secret_ref',
        dataType: 'TEXT',
        nullable: true,
        redacted: 'CREDENTIAL',
        description: '[REDACTED — CREDENTIAL] Secret vault reference excluded from schema metadata.',
      },
      {
        name: 'last_seen_utc',
        dataType: 'TIMESTAMP',
        indexed: true,
        description: 'Most recent verified telemetry heartbeat timestamp in UTC.',
      },
    ],
  },
  {
    id: 'devices',
    name: 'devices',
    cluster: 'topology',
    evidenceClass: 'PROPOSED',
    summary:
      'Physical or virtual hardware endpoints bound to a logical node over USB, ADB, SSH, or local filesystem mounts.',
    telemetryRole:
      'Maps hardware transport interfaces and endpoint fingerprints to logical node records.',
    x: 450,
    y: 40,
    width: 320,
    columns: [
      {
        name: 'device_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Unique hardware endpoint record identifier.',
      },
      {
        name: 'node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Owning logical node in the Nexus topology.',
      },
      {
        name: 'device_class',
        dataType: 'TEXT',
        description: 'Hardware category (desktop, laptop, handset, chromebook, removable).',
      },
      {
        name: 'transport_interface',
        dataType: 'TEXT',
        indexed: true,
        description: 'Observed link layer (ADB, USB, SSH, SCP, rsync, local-fs, rclone).',
      },
      {
        name: 'hw_fingerprint_sha256',
        dataType: 'CHAR(64)',
        description: 'One-way SHA-256 digest of non-secret hardware traits.',
      },
      {
        name: 'hardware_serial',
        dataType: 'TEXT',
        nullable: true,
        redacted: 'PII',
        description: '[REDACTED — PII] Device serial / IMEI / MAC stripped from forensic exports.',
      },
      {
        name: 'adb_private_key',
        dataType: 'TEXT',
        nullable: true,
        redacted: 'PRIVATE_KEY',
        description: '[REDACTED — PRIVATE_KEY] Transport private key material never emitted.',
      },
      {
        name: 'registered_utc',
        dataType: 'TIMESTAMP',
        description: 'Timestamp when endpoint record entered the registry.',
      },
    ],
  },
  {
    id: 'identities',
    name: 'identities',
    cluster: 'topology',
    evidenceClass: 'PROPOSED',
    summary:
      'Sanitized operator, service, and automation principal registry linked to commands, events, and provenance.',
    telemetryRole:
      'Attributes historical telemetry actions without exposing credentials, OAuth tokens, cookies, or personal PII.',
    x: 860,
    y: 40,
    width: 320,
    columns: [
      {
        name: 'identity_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Pseudonymous principal identifier.',
      },
      {
        name: 'principal_type',
        dataType: 'TEXT',
        indexed: true,
        description: 'Class of actor (human_operator, daemon, sync_agent, verifier).',
      },
      {
        name: 'role_scope',
        dataType: 'TEXT',
        description: 'Authorization scope boundary (read_only, sync_operator, auditor).',
      },
      {
        name: 'public_key_sha256',
        dataType: 'CHAR(64)',
        description: 'SHA-256 hash of public verification key.',
      },
      {
        name: 'operator_email',
        dataType: 'TEXT',
        nullable: true,
        redacted: 'PII',
        description: '[REDACTED — PII] Operator email address masked during read-only inspection.',
      },
      {
        name: 'password_hash',
        dataType: 'TEXT',
        nullable: true,
        redacted: 'CREDENTIAL',
        description: '[REDACTED — CREDENTIAL] Authentication digest excluded from report.',
      },
      {
        name: 'oauth_token_blob',
        dataType: 'TEXT',
        nullable: true,
        redacted: 'OAUTH_TOKEN',
        description: '[REDACTED — OAUTH_TOKEN] Cloud drive or provider OAuth credentials masked.',
      },
      {
        name: 'session_cookie',
        dataType: 'TEXT',
        nullable: true,
        redacted: 'COOKIE',
        description: '[REDACTED — COOKIE] Session cookie jar excluded from schema metadata.',
      },
    ],
  },
  {
    id: 'routing_policies',
    name: 'routing_policies',
    cluster: 'recovery',
    evidenceClass: 'PROPOSED',
    summary:
      'Core Fusion and SYNAPSE subsystem routing definitions linking nodes to model/provider adapters.',
    telemetryRole:
      'Captures how requests route across Nexus Core, local LLMs, and external adapters with redacted credentials.',
    x: 1270,
    y: 40,
    width: 320,
    columns: [
      {
        name: 'policy_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Unique routing rule identifier.',
      },
      {
        name: 'node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Node enforcing this routing policy.',
      },
      {
        name: 'source_subsystem',
        dataType: 'TEXT',
        indexed: true,
        description: 'Originating component (e.g. SYNAPSE, Nexus_Core, GaiasWindow).',
      },
      {
        name: 'target_adapter',
        dataType: 'TEXT',
        description: 'Target provider or runtime adapter (e.g. gaia-llm, local_bridge).',
      },
      {
        name: 'fallback_policy_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'routing_policies', column: 'policy_id' },
        description: 'Self-referencing fallback routing policy on adapter failure.',
      },
      {
        name: 'provider_api_key',
        dataType: 'TEXT',
        nullable: true,
        redacted: 'API_KEY',
        description: '[REDACTED — API_KEY] External model provider API key strictly redacted.',
      },
      {
        name: 'effective_from_utc',
        dataType: 'TIMESTAMP',
        indexed: true,
        description: 'UTC timestamp when routing policy revision took effect.',
      },
    ],
  },
  {
    id: 'memory_segments',
    name: 'memory_segments',
    cluster: 'memory',
    evidenceClass: 'PROPOSED',
    summary:
      'Immutable Memory Fabric and engram storage segments indexed by content SHA-256 and parent lineage.',
    telemetryRole:
      'Tracks versioned knowledge segments, engram namespaces, and cross-node memory provenance.',
    x: 40,
    y: 440,
    width: 320,
    columns: [
      {
        name: 'segment_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Unique engram / Memory Fabric segment identifier.',
      },
      {
        name: 'origin_node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Node where this memory segment was originally authored or captured.',
      },
      {
        name: 'parent_segment_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'memory_segments', column: 'segment_id' },
        description: 'Self-reference to predecessor engram revision.',
      },
      {
        name: 'engram_namespace',
        dataType: 'TEXT',
        indexed: true,
        description: 'Logical Memory Fabric partition (e.g. episodic, semantic, operational).',
      },
      {
        name: 'tier_class',
        dataType: 'TEXT',
        description: 'Storage tier (hot_ram, warm_sqlite, cold_archive, securefs).',
      },
      {
        name: 'content_sha256',
        dataType: 'CHAR(64)',
        indexed: true,
        description: 'SHA-256 digest of canonical serialized segment payload.',
      },
      {
        name: 'byte_size',
        dataType: 'INTEGER',
        description: 'Exact payload length in bytes.',
      },
      {
        name: 'captured_utc',
        dataType: 'TIMESTAMP',
        indexed: true,
        description: 'Creation timestamp verified by ledger or database record.',
      },
    ],
  },
  {
    id: 'sync_sessions',
    name: 'sync_sessions',
    cluster: 'telemetry',
    evidenceClass: 'PROPOSED',
    summary:
      'Sovereign Link synchronization runs capturing source/target endpoints, transport protocol, and directionality.',
    telemetryRole:
      'Directly links source and destination nodes/devices to transfer manifests, snapshots, and audit events.',
    x: 450,
    y: 440,
    width: 320,
    columns: [
      {
        name: 'session_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Unique synchronization execution identifier.',
      },
      {
        name: 'source_node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Origin node initiating the Sovereign Link transfer.',
      },
      {
        name: 'target_node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Destination node receiving synchronized artifacts.',
      },
      {
        name: 'source_device_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'devices', column: 'device_id' },
        description: 'Specific source hardware interface used for transport.',
      },
      {
        name: 'transport_protocol',
        dataType: 'TEXT',
        indexed: true,
        description: 'Transfer channel (adb_push, rsync_ssh, scp, rclone, local_cp).',
      },
      {
        name: 'direction_mode',
        dataType: 'TEXT',
        description: 'Synchronization topology (one_way_push, one_way_pull, bidirectional).',
      },
      {
        name: 'manifest_sha256',
        dataType: 'CHAR(64)',
        description: 'SHA-256 hash of synchronized file manifest.',
      },
      {
        name: 'started_utc',
        dataType: 'TIMESTAMP',
        indexed: true,
        description: 'UTC start timestamp of the transfer session.',
      },
    ],
  },
  {
    id: 'events',
    name: 'events',
    cluster: 'telemetry',
    evidenceClass: 'PROPOSED',
    summary:
      'Append-only historical telemetry log of commands, sync steps, verifications, and state transitions.',
    telemetryRole:
      'Central temporal spine joining nodes, devices, identities, and sync sessions to immutable provenance records.',
    x: 860,
    y: 440,
    width: 320,
    columns: [
      {
        name: 'event_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Monotonic ULID / UUID for historical telemetry ordering.',
      },
      {
        name: 'node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Node on which the telemetry event occurred.',
      },
      {
        name: 'device_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'devices', column: 'device_id' },
        description: 'Hardware endpoint associated with the event, if applicable.',
      },
      {
        name: 'identity_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'identities', column: 'identity_id' },
        description: 'Redacted principal that invoked or verified the action.',
      },
      {
        name: 'sync_session_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'sync_sessions', column: 'session_id' },
        description: 'Parent Sovereign Link sync session when event is transfer-related.',
      },
      {
        name: 'event_type',
        dataType: 'TEXT',
        indexed: true,
        description: 'Telemetry verb (command_exec, hash_verify, sync_commit, rollback_trigger).',
      },
      {
        name: 'command_digest_sha256',
        dataType: 'CHAR(64)',
        description: 'SHA-256 hash of normalized command or telemetry payload.',
      },
      {
        name: 'occurred_utc',
        dataType: 'TIMESTAMP',
        indexed: true,
        description: 'UTC timestamp of event emission.',
      },
    ],
  },
  {
    id: 'artifacts',
    name: 'artifacts',
    cluster: 'provenance',
    evidenceClass: 'PROPOSED',
    summary:
      'Canonical manifest of source scripts, databases, configs, and documents with cryptographic digests.',
    telemetryRole:
      'Stores immutable SHA-256 fingerprints, filesystem timestamps, and earliest Git commits for every inspected file.',
    x: 1270,
    y: 440,
    width: 320,
    columns: [
      {
        name: 'artifact_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Unique canonical artifact registry key.',
      },
      {
        name: 'origin_node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Source node where the file was archived or collected.',
      },
      {
        name: 'canonical_path',
        dataType: 'TEXT',
        indexed: true,
        description: 'Exact preserved relative or absolute historical path.',
      },
      {
        name: 'sha256_digest',
        dataType: 'CHAR(64)',
        indexed: true,
        description: 'Cryptographic SHA-256 digest computed read-only over raw bytes.',
      },
      {
        name: 'byte_size',
        dataType: 'INTEGER',
        description: 'Exact byte count of the unmodified source artifact.',
      },
      {
        name: 'git_first_commit_sha',
        dataType: 'CHAR(40)',
        nullable: true,
        description: 'Earliest Git commit SHA introducing this path, when .git exists.',
      },
      {
        name: 'sensitivity_level',
        dataType: 'TEXT',
        description: 'Redaction sensitivity tier (PUBLIC, INTERNAL, SENSITIVE_REDACTED).',
      },
      {
        name: 'fs_mtime_utc',
        dataType: 'TIMESTAMP',
        description: 'Filesystem modification timestamp (never used alone as creation proof).',
      },
    ],
  },
  {
    id: 'snapshots',
    name: 'snapshots',
    cluster: 'recovery',
    evidenceClass: 'PROPOSED',
    summary:
      'Point-in-time cryptographic state captures taken before or after Sovereign Link synchronization.',
    telemetryRole:
      'Links filesystem/database root Merkle hashes to nodes and sync runs for deterministic recovery.',
    x: 180,
    y: 860,
    width: 330,
    columns: [
      {
        name: 'snapshot_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Unique snapshot checkpoint identifier.',
      },
      {
        name: 'node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Node whose state was captured in this snapshot.',
      },
      {
        name: 'sync_session_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'sync_sessions', column: 'session_id' },
        description: 'Sync run that generated this pre/post-transfer snapshot.',
      },
      {
        name: 'parent_snapshot_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'snapshots', column: 'snapshot_id' },
        description: 'Previous snapshot forming a verifiable state chain.',
      },
      {
        name: 'root_tree_sha256',
        dataType: 'CHAR(64)',
        indexed: true,
        description: 'SHA-256 digest of the snapshot tree manifest.',
      },
      {
        name: 'storage_backend',
        dataType: 'TEXT',
        description: 'Underlying snapshot layer (SecureFS, tar_zstd, sqlite_backup, btrfs).',
      },
      {
        name: 'created_utc',
        dataType: 'TIMESTAMP',
        indexed: true,
        description: 'UTC creation timestamp of the snapshot.',
      },
    ],
  },
  {
    id: 'rollback_points',
    name: 'rollback_points',
    cluster: 'recovery',
    evidenceClass: 'PROPOSED',
    summary:
      'Audited recovery actions restoring a node from a verified snapshot following an anomaly or failed sync.',
    telemetryRole:
      'Establishes whether rollback was executed and verified via pre- and post-restoration hashes.',
    x: 640,
    y: 860,
    width: 330,
    columns: [
      {
        name: 'rollback_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Unique rollback execution record identifier.',
      },
      {
        name: 'snapshot_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'snapshots', column: 'snapshot_id' },
        description: 'Target snapshot restored during rollback.',
      },
      {
        name: 'triggered_by_event_id',
        dataType: 'TEXT',
        isForeignKey: true,
        indexed: true,
        references: { table: 'events', column: 'event_id' },
        description: 'Telemetry event that initiated recovery.',
      },
      {
        name: 'target_node_id',
        dataType: 'TEXT',
        isForeignKey: true,
        references: { table: 'nodes', column: 'node_id' },
        description: 'Node on which state restoration occurred.',
      },
      {
        name: 'pre_rollback_sha256',
        dataType: 'CHAR(64)',
        description: 'State root hash recorded immediately prior to rollback.',
      },
      {
        name: 'post_rollback_sha256',
        dataType: 'CHAR(64)',
        description: 'Verified state root hash matching snapshot after rollback.',
      },
      {
        name: 'executed_utc',
        dataType: 'TIMESTAMP',
        indexed: true,
        description: 'UTC timestamp when rollback completed.',
      },
    ],
  },
  {
    id: 'provenance_records',
    name: 'provenance_records',
    cluster: 'provenance',
    evidenceClass: 'PROPOSED',
    summary:
      'Tamper-evident chain-of-custody ledger binding artifacts, memory segments, telemetry events, and Git commits.',
    telemetryRole:
      'Implements the ORIGIN-to-ARCHIVAL lineage graph with cryptographic hash chaining and evidence classifications.',
    x: 1110,
    y: 860,
    width: 360,
    columns: [
      {
        name: 'provenance_id',
        dataType: 'TEXT',
        isPrimaryKey: true,
        description: 'Unique ledger entry identifier.',
      },
      {
        name: 'artifact_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        indexed: true,
        references: { table: 'artifacts', column: 'artifact_id' },
        description: 'Canonical artifact covered by this provenance record.',
      },
      {
        name: 'event_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        indexed: true,
        references: { table: 'events', column: 'event_id' },
        description: 'Telemetry event that produced or verified the artifact.',
      },
      {
        name: 'segment_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        indexed: true,
        references: { table: 'memory_segments', column: 'segment_id' },
        description: 'Memory Fabric engram segment linked to this lineage entry.',
      },
      {
        name: 'verified_by_identity_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'identities', column: 'identity_id' },
        description: 'Redacted identity that attested the provenance record.',
      },
      {
        name: 'parent_provenance_id',
        dataType: 'TEXT',
        isForeignKey: true,
        nullable: true,
        references: { table: 'provenance_records', column: 'provenance_id' },
        description: 'Predecessor entry in the cryptographic provenance chain.',
      },
      {
        name: 'lineage_stage',
        dataType: 'TEXT',
        indexed: true,
        description: 'ORIGIN | RECORD | DESIGN | IMPLEMENTATION | INTEGRATION | OPERATION | REVISION | VALIDATION | ARCHIVAL.',
      },
      {
        name: 'evidence_class',
        dataType: 'TEXT',
        indexed: true,
        description: 'VERIFIED | OBSERVED | REPORTED | INFERRED | PROPOSED.',
      },
      {
        name: 'entry_sha256',
        dataType: 'CHAR(64)',
        description: 'SHA-256 digest chaining current record fields to parent_provenance_id.',
      },
    ],
  },
];

export const IRDATABASE_REFERENCE_RELATIONSHIPS: ErdRelationship[] = [
  {
    id: 'rel-devices-nodes',
    fromTable: 'devices',
    fromColumn: 'node_id',
    toTable: 'nodes',
    toColumn: 'node_id',
    cardinality: 'N:1',
    label: 'attached_to',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Multiple hardware interfaces/devices bind to a single logical Nexus node.',
  },
  {
    id: 'rel-routing-nodes',
    fromTable: 'routing_policies',
    fromColumn: 'node_id',
    toTable: 'nodes',
    toColumn: 'node_id',
    cardinality: 'N:1',
    label: 'enforced_on',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Each node evaluates one or more Core Fusion / SYNAPSE adapter routing policies.',
  },
  {
    id: 'rel-memory-nodes',
    fromTable: 'memory_segments',
    fromColumn: 'origin_node_id',
    toTable: 'nodes',
    toColumn: 'node_id',
    cardinality: 'N:1',
    label: 'authored_on',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Anchors every Memory Fabric engram segment to its originating machine/environment.',
  },
  {
    id: 'rel-sync-source-node',
    fromTable: 'sync_sessions',
    fromColumn: 'source_node_id',
    toTable: 'nodes',
    toColumn: 'node_id',
    cardinality: 'N:1',
    label: 'source_endpoint',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Identifies the source machine initiating a Sovereign Link transfer.',
  },
  {
    id: 'rel-sync-target-node',
    fromTable: 'sync_sessions',
    fromColumn: 'target_node_id',
    toTable: 'nodes',
    toColumn: 'node_id',
    cardinality: 'N:1',
    label: 'target_endpoint',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Identifies the destination machine receiving synchronized payloads.',
  },
  {
    id: 'rel-sync-device',
    fromTable: 'sync_sessions',
    fromColumn: 'source_device_id',
    toTable: 'devices',
    toColumn: 'device_id',
    cardinality: 'N:1',
    label: 'via_transport',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Captures the physical or virtual hardware link (ADB/USB/SSH) executing the sync.',
  },
  {
    id: 'rel-events-nodes',
    fromTable: 'events',
    fromColumn: 'node_id',
    toTable: 'nodes',
    toColumn: 'node_id',
    cardinality: 'N:1',
    label: 'emitted_by',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Every historical telemetry record traces back to an emitting node.',
  },
  {
    id: 'rel-events-devices',
    fromTable: 'events',
    fromColumn: 'device_id',
    toTable: 'devices',
    toColumn: 'device_id',
    cardinality: '0..1:N',
    label: 'observed_on_device',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Optionally binds hardware-level transport events to a registered device.',
  },
  {
    id: 'rel-events-identities',
    fromTable: 'events',
    fromColumn: 'identity_id',
    toTable: 'identities',
    toColumn: 'identity_id',
    cardinality: 'N:1',
    label: 'invoked_by',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Attributes commands and verifications to a redacted principal.',
  },
  {
    id: 'rel-events-sync',
    fromTable: 'events',
    fromColumn: 'sync_session_id',
    toTable: 'sync_sessions',
    toColumn: 'session_id',
    cardinality: 'N:1',
    label: 'logged_in_session',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Correlates granular transfer telemetry events to a Sovereign Link sync run.',
  },
  {
    id: 'rel-artifacts-nodes',
    fromTable: 'artifacts',
    fromColumn: 'origin_node_id',
    toTable: 'nodes',
    toColumn: 'node_id',
    cardinality: 'N:1',
    label: 'collected_from',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Records the host machine from which each hashed artifact originated.',
  },
  {
    id: 'rel-snapshots-nodes',
    fromTable: 'snapshots',
    fromColumn: 'node_id',
    toTable: 'nodes',
    toColumn: 'node_id',
    cardinality: 'N:1',
    label: 'captures_node',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Binds cryptographic filesystem/DB snapshots to the captured node.',
  },
  {
    id: 'rel-snapshots-sync',
    fromTable: 'snapshots',
    fromColumn: 'sync_session_id',
    toTable: 'sync_sessions',
    toColumn: 'session_id',
    cardinality: 'N:1',
    label: 'checkpoint_for',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Links pre-sync and post-sync snapshots to their governing Sovereign Link session.',
  },
  {
    id: 'rel-rollback-snapshots',
    fromTable: 'rollback_points',
    fromColumn: 'snapshot_id',
    toTable: 'snapshots',
    toColumn: 'snapshot_id',
    cardinality: 'N:1',
    label: 'restores_from',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Specifies the exact immutable snapshot restored by a rollback event.',
  },
  {
    id: 'rel-rollback-events',
    fromTable: 'rollback_points',
    fromColumn: 'triggered_by_event_id',
    toTable: 'events',
    toColumn: 'event_id',
    cardinality: '1:1',
    label: 'triggered_by',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Ties every recovery action to its auditable triggering telemetry event.',
  },
  {
    id: 'rel-provenance-artifacts',
    fromTable: 'provenance_records',
    fromColumn: 'artifact_id',
    toTable: 'artifacts',
    toColumn: 'artifact_id',
    cardinality: 'N:1',
    label: 'attests_artifact',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Tracks lifecycle stages of canonical files across revisions and archival.',
  },
  {
    id: 'rel-provenance-events',
    fromTable: 'provenance_records',
    fromColumn: 'event_id',
    toTable: 'events',
    toColumn: 'event_id',
    cardinality: 'N:1',
    label: 'evidenced_by',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Grounds provenance ledger transitions in recorded execution events.',
  },
  {
    id: 'rel-provenance-memory',
    fromTable: 'provenance_records',
    fromColumn: 'segment_id',
    toTable: 'memory_segments',
    toColumn: 'segment_id',
    cardinality: 'N:1',
    label: 'traces_engram',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Links Memory Fabric engram hashes directly into the forensic custody chain.',
  },
  {
    id: 'rel-provenance-identities',
    fromTable: 'provenance_records',
    fromColumn: 'verified_by_identity_id',
    toTable: 'identities',
    toColumn: 'identity_id',
    cardinality: 'N:1',
    label: 'attested_by',
    evidenceClass: 'PROPOSED',
    telemetrySemantics: 'Records the sanitized principal responsible for verification sign-off.',
  },
];

export function generateSanitizedSqlDdl(tables: ErdTable[]): string {
  const header = [
    '-- IRDatabase Sanitized Telemetry Schema DDL',
    '-- Classification: Read-only forensic representation (PII & credentials redacted)',
    '-- Note: Columns tagged [REDACTED] are excluded from metadata exports and masked.',
    '',
  ];

  const blocks = tables.map((table) => {
    const colLines: string[] = [];
    const fkLines: string[] = [];

    for (const col of table.columns) {
      if (col.redacted) {
        colLines.push(
          `  -- ${col.name} [REDACTED: ${col.redacted}] -- omitted from forensic metadata export`
        );
        continue;
      }
      const pk = col.isPrimaryKey ? ' PRIMARY KEY' : '';
      const nn = !col.nullable && !col.isPrimaryKey ? ' NOT NULL' : '';
      colLines.push(`  ${col.name} ${col.dataType}${pk}${nn}`);

      if (col.isForeignKey && col.references) {
        fkLines.push(
          `  FOREIGN KEY (${col.name}) REFERENCES ${col.references.table}(${col.references.column})`
        );
      }
    }

    const body = [...colLines, ...fkLines].join(',\n');
    const cleanBody = body.replace(/,\n(\s*--)/g, '\n$1');

    return [
      `-- Table: ${table.name} [${table.evidenceClass}]${table.sourceArtifact ? ` | Source: ${table.sourceArtifact}` : ''}`,
      `CREATE TABLE ${table.name} (`,
      cleanBody,
      `);`,
    ].join('\n');
  });

  return [...header, ...blocks].join('\n\n');
}

export function generateMermaidErDiagram(
  tables: ErdTable[],
  relationships: ErdRelationship[]
): string {
  const lines: string[] = ['erDiagram'];

  for (const table of tables) {
    lines.push(`  ${table.name} {`);
    for (const col of table.columns) {
      const safeType = col.dataType.replace(/\([^)]*\)/g, '');
      const keyTag = col.isPrimaryKey
        ? ' PK'
        : col.isForeignKey
          ? ' FK'
          : '';
      const comment = col.redacted
        ? ` "REDACTED_${col.redacted}"`
        : '';
      lines.push(`    ${safeType} ${col.name}${keyTag}${comment}`);
    }
    lines.push('  }');
  }

  lines.push('');

  for (const rel of relationships) {
    const symbol =
      rel.cardinality === '1:1'
        ? '||--||'
        : rel.cardinality === '0..1:N'
          ? '}o--o|'
          : '}o--||';
    lines.push(`  ${rel.fromTable} ${symbol} ${rel.toTable} : "${rel.label}"`);
  }

  return lines.join('\n');
}
