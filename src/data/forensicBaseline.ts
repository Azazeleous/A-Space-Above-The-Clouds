import {
  CoreFusionEdge,
  CoreFusionNode,
  LineageEntry,
  MissingEvidenceItem,
  SovereignLinkDetermination,
  ZenithBridgeAnchor,
  ZenithQuestionItem,
} from '../types/forensics';

export const ZENITH_BRIDGE_ANCHOR: ZenithBridgeAnchor = {
  reportedRecordsCount: 56,
  ledgerChainClaim: 'Valid append-only ledger chain (REPORTED by Memory Bridge; awaiting local/Drive verification)',
  ledgerHeadSha256: '0da8e1ae7f919880876cb3f5dfc17e94c8f30af9cd0d8c868a161ef35c4da0ce',
  zenithIndexArtifacts: 62,
  zenithIndexBlocks: 115,
  recoveryArchiveSha256: '56fcedeeb04efb499a8b93e2fe6dce2fd54c15737ab4a29bf3e6f5cc57a15b30',
  promotedDetailedCount: 20,
  unpromotedRemainingCount: 42,
  evidenceClass: 'REPORTED',
};

export const INITIAL_ZENITH_QUESTIONS: ZenithQuestionItem[] = [
  {
    code: 'A',
    question: 'What were the original two endpoints of Sovereign Link?',
    finding: 'Not independently verified yet — awaiting Samsung/Termux and GAIASWINDOW/HPAIO bootstrap scripts or logs.',
    evidenceClass: 'MISSING',
    supportingArtifacts: [],
  },
  {
    code: 'B',
    question: 'What transport was actually used?',
    finding: 'Not verified — requires executable script or session log proof distinguishing ADB, SSH, SCP, rsync, rclone, or filesystem sync.',
    evidenceClass: 'MISSING',
    supportingArtifacts: [],
  },
  {
    code: 'C',
    question: 'Which device initiated the connection?',
    finding: 'Not verified — requires outbound command invocation logs, cron/Termux scripts, or SSH/ADB initiator telemetry.',
    evidenceClass: 'MISSING',
    supportingArtifacts: [],
  },
  {
    code: 'D',
    question: 'Was synchronization one-way or bidirectional?',
    finding: 'Not verified — requires script flags or conflict-resolution logs.',
    evidenceClass: 'MISSING',
    supportingArtifacts: [],
  },
  {
    code: 'E',
    question: 'Which directories and state databases were synchronized?',
    finding: 'Not verified — requires manifest paths, sparsebundle mounts, or rsync/rclone include lists.',
    evidenceClass: 'MISSING',
    supportingArtifacts: [],
  },
  {
    code: 'F',
    question: 'What was the role of IRDatabase?',
    finding: 'Reference schema modeled as PROPOSED (11 telemetry/provenance tables); awaiting actual SQLite/SQL artifact inspection.',
    evidenceClass: 'PROPOSED',
    supportingArtifacts: [],
  },
  {
    code: 'G',
    question: 'Did Nexus Core and Synapse share a runtime, or communicate through an adapter?',
    finding: 'Not verified — requires import graphs, IPC definitions, or Synapse.sparsebundle / Nexus_Core runtime code.',
    evidenceClass: 'MISSING',
    supportingArtifacts: [],
  },
  {
    code: 'H',
    question: 'What was Core Fusion’s earliest executable implementation?',
    finding: 'UNCERTIFIED — Core Fusion cannot be certified until earliest executable source code and timestamps/Git SHAs are audited.',
    evidenceClass: 'MISSING',
    supportingArtifacts: [],
  },
  {
    code: 'I',
    question: 'Were snapshots, hash verification, rollback, transaction journals, and append-only audit records actually implemented?',
    finding: 'Memory Bridge reports an append-only chain head (0da8e1ae...da0ce), classified REPORTED until ledger/script implementation is independently verified.',
    evidenceClass: 'REPORTED',
    supportingArtifacts: [],
  },
  {
    code: 'J',
    question: 'Which artifacts establish the historical relationship among Nexus Core, Synapse, ADAM, EVE, Memory Fabric, and Golden Wrapper?',
    finding: 'Not verified — requires audited cross-references across GAIA_SOURCE_RECOVERY_V1, ZENITH SOVEREIGN CORE, and sparsebundle archives.',
    evidenceClass: 'MISSING',
    supportingArtifacts: [],
  },
];

export const FORENSIC_SEARCH_LEXICON: string[] = [
  'Sovereign Link',
  'sovereign-link',
  'core fusion',
  'fusion',
  'Nexus_Core',
  'NEXUS_CORE_README',
  'nexus-bridge',
  'SYNAPSE',
  'SecureFS',
  'ADAM',
  'Aether',
  'Resonance',
  'Kairo',
  'OmniKernel',
  'NexusAura',
  'gaia-llm',
  'Memory Fabric',
  'engram',
  'irdatabase',
  'IRDatabase',
  'ledger',
  'snapshot',
  'rollback',
  'sha256',
  'manifest',
  'provenance',
  'HPAIO',
  'GAIASWINDOW',
  'Samsung',
  'Termux',
  'ADB',
  'Chromebook',
  'Penguin',
  'Optiplex',
  'rsync',
  'scp',
  'ssh',
  'rclone',
  'Google Drive',
  'OneDrive',
  'ZENITH',
  'ZENITH SOVEREIGN CORE',
  'GAIA_SOURCE_RECOVERY_V1',
  'Synapse.sparsebundle',
  'Nexus.sparsebundle',
  'ChimeraSystem.sparsebundle',
  'EVE',
  'Golden Wrapper',
  'Memory Bridge',
  '0da8e1ae7f919880876cb3f5dfc17e94c8f30af9cd0d8c868a161ef35c4da0ce',
  '56fcedeeb04efb499a8b93e2fe6dce2fd54c15737ab4a29bf3e6f5cc57a15b30',
];

export const INITIAL_MISSING_EVIDENCE: MissingEvidenceItem[] = [
  {
    id: 'miss-readme',
    target: 'NEXUS_CORE_README.md',
    category: 'Documentation',
    status: 'MISSING',
    requiredToVerify:
      'Original Markdown document to compare documented architecture claims (REPORTED) against executable code.',
  },
  {
    id: 'miss-bridge-core',
    target: '/nexus-bridge/Nexus_Core/',
    category: 'Directory Tree',
    status: 'MISSING',
    requiredToVerify:
      'Source tree containing Nexus Core bridge scripts, imports, and configuration files.',
  },
  {
    id: 'miss-gaiaswindow',
    target: '/Nexus_Core/GaiasWindow_Complete/',
    category: 'Directory Tree',
    status: 'MISSING',
    requiredToVerify:
      'Historical GaiasWindow UI/runtime artifacts to distinguish UI labels from verified backend capabilities.',
  },
  {
    id: 'miss-ae-root',
    target: '/home/Æ/ (or equivalent Nexus root)',
    category: 'Directory Tree',
    status: 'MISSING',
    requiredToVerify:
      'Historical host root directory structure, environment configs, and path mappings.',
  },
  {
    id: 'miss-bootstrap',
    target: 'sovereign-link-bootstrap.sh',
    category: 'Bootstrap / Verification Script',
    status: 'MISSING',
    requiredToVerify:
      'Shell script establishing source/destination endpoints, transport protocol (ADB/SSH/rsync/etc.), and auth mechanism.',
  },
  {
    id: 'miss-verify-script',
    target: 'verify-sovereign-link.sh',
    category: 'Bootstrap / Verification Script',
    status: 'MISSING',
    requiredToVerify:
      'Verification script proving SHA-256 integrity checks, manifest comparison, and snapshot/rollback hooks.',
  },
  {
    id: 'miss-irdb',
    target: 'IRDatabase (.db / .sqlite / .sqlite3 / .sql)',
    category: 'Database / IR Schema',
    status: 'MISSING',
    requiredToVerify:
      'Actual SQLite or SQL schema files to promote the PROPOSED IRDatabase ERD to OBSERVED/VERIFIED.',
  },
  {
    id: 'miss-ledgers',
    target: 'Manifests, Ledgers & Configs (.jsonl / .json / .yaml / .yml / .meta)',
    category: 'Manifest / Ledger',
    status: 'MISSING',
    requiredToVerify:
      'Execution logs, provenance ledgers, and SHA-256 manifests proving synchronization actually executed.',
  },
  {
    id: 'miss-git',
    target: '.git metadata & commit history',
    category: 'Git Provenance',
    status: 'MISSING',
    requiredToVerify:
      'Git commit SHAs, author timestamps, and rename history required to establish true earliest introduction dates.',
  },
  {
    id: 'miss-zenith-archive',
    target: 'GAIA_SOURCE_RECOVERY_V1 / ZENITH SOVEREIGN CORE (SHA-256 56fcedee...5b30)',
    category: 'Manifest / Ledger',
    status: 'MISSING',
    requiredToVerify:
      'Recovery archive containing all 62 source artifacts and 115 extracted blocks (42 artifacts still unpromoted beyond the initial 20).',
  },
  {
    id: 'miss-sparsebundles',
    target: 'Synapse.sparsebundle / Nexus.sparsebundle / ChimeraSystem.sparsebundle',
    category: 'Directory Tree',
    status: 'MISSING',
    requiredToVerify:
      'Disk bundle artifacts required to verify Nexus Core vs Synapse runtime separation, ADAM/EVE/Golden Wrapper links, and Core Fusion chronology.',
  },
];

export const INITIAL_SOVEREIGN_LINK_MATRIX: SovereignLinkDetermination[] = [
  {
    index: 1,
    question: 'Earliest artifact containing Sovereign Link or equivalent implementation',
    finding:
      'Not established — no historical Nexus/GAIA files or .git history were supplied in the initial workspace.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 2,
    question: 'Creation / modification timestamp supported by filesystem or Git evidence',
    finding:
      'Not established — requires .git/logs/HEAD or commit objects; copied filesystem timestamps alone are insufficient.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 3,
    question: 'Original source endpoint',
    finding:
      'Not established — candidate hosts in brief (HPAIO, Samsung/Termux, Chromebook/Penguin, Optiplex) lack artifact proof.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 4,
    question: 'Original destination endpoint',
    finding:
      'Not established — destination host, mount path, or cloud remote cannot be verified without bootstrap scripts or logs.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 5,
    question: 'Transport used (ADB, USB, SSH, SCP, rsync, rclone, network, filesystem)',
    finding:
      'Not established — requires read-only inspection of sovereign-link-bootstrap.sh, sync configs, or transfer logs.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 6,
    question: 'Files / directories synchronized',
    finding:
      'Not established — no include/exclude lists, rsync targets, or manifest entries observed.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 7,
    question: 'Synchronization directionality (one-way vs. bidirectional)',
    finding:
      'Not established — requires script flags, rclone bisync/copy directives, or bidirectional conflict logs.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 8,
    question: 'Authentication / authorization mechanism',
    finding:
      'Not established — no SSH key config, ADB key authorization, OAuth client config, or RBAC policy observed.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 9,
    question: 'Hash / integrity mechanism',
    finding:
      'Not established — requires verify-sovereign-link.sh or SHA-256 manifest ledger artifacts.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 10,
    question: 'Snapshot and rollback implementation',
    finding:
      'Not established — no SecureFS snapshot scripts, SQLite backup routines, or rollback execution logs present.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 11,
    question: 'Logging / ledger / provenance implementation',
    finding:
      'Not established — no .jsonl event logs, provenance manifests, or IRDatabase tables present in initial workspace.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
  {
    index: 12,
    question: 'Implementation reality (implemented vs. configured, documented, simulated, proposed)',
    finding:
      'Cannot classify execution reality until historical artifacts are loaded into the read-only forensic scanner.',
    evidenceClass: 'MISSING',
    implementationState: 'UNVERIFIED',
    citations: [],
  },
];

export const INITIAL_CORE_FUSION_NODES: CoreFusionNode[] = [
  {
    id: 'nexus-core',
    label: 'Nexus Core',
    layer: 'core',
    evidenceClass: 'PROPOSED',
    x: 420,
    y: 70,
    description:
      'Central orchestration runtime referenced in NEXUS_CORE_README.md and /nexus-bridge/Nexus_Core/.',
    matchedArtifacts: [],
  },
  {
    id: 'omnikernel',
    label: 'OmniKernel',
    layer: 'core',
    evidenceClass: 'PROPOSED',
    x: 110,
    y: 70,
    description:
      'Low-level execution kernel candidate; requires code import proof before linking to Core Fusion.',
    matchedArtifacts: [],
  },
  {
    id: 'gaiaswindow',
    label: 'GaiasWindow',
    layer: 'core',
    evidenceClass: 'PROPOSED',
    x: 730,
    y: 70,
    description:
      'Interface layer (/Nexus_Core/GaiasWindow_Complete/); UI labels must not be treated as execution proof.',
    matchedArtifacts: [],
  },
  {
    id: 'synapse',
    label: 'SYNAPSE',
    layer: 'routing',
    evidenceClass: 'PROPOSED',
    x: 240,
    y: 230,
    description:
      'Subsystem routing and inter-component messaging layer connecting core orchestration to adapters.',
    matchedArtifacts: [],
  },
  {
    id: 'gaia-llm',
    label: 'gaia-llm / Adapters',
    layer: 'routing',
    evidenceClass: 'PROPOSED',
    x: 590,
    y: 230,
    description:
      'Model and provider adapter layer (ADAM, Aether, Resonance, Kairo, NexusAura candidates).',
    matchedArtifacts: [],
  },
  {
    id: 'irdatabase',
    label: 'IRDatabase',
    layer: 'memory',
    evidenceClass: 'PROPOSED',
    x: 110,
    y: 390,
    description:
      'Relational telemetry, node/device registry, event history, and provenance ledger store.',
    matchedArtifacts: [],
  },
  {
    id: 'memory-fabric',
    label: 'Memory Fabric / Engram',
    layer: 'memory',
    evidenceClass: 'PROPOSED',
    x: 420,
    y: 390,
    description:
      'Persistent memory segment and engram lineage layer linked by SHA-256 content hashes.',
    matchedArtifacts: [],
  },
  {
    id: 'securefs',
    label: 'SecureFS / Recovery',
    layer: 'memory',
    evidenceClass: 'PROPOSED',
    x: 730,
    y: 390,
    description:
      'Integrity verification, cryptographic snapshots, and rollback checkpoint layer.',
    matchedArtifacts: [],
  },
  {
    id: 'sovereign-link',
    label: 'Sovereign Link',
    layer: 'bridge',
    evidenceClass: 'PROPOSED',
    x: 420,
    y: 540,
    description:
      'Cross-device synchronization bridge (sovereign-link-bootstrap.sh & verify-sovereign-link.sh).',
    matchedArtifacts: [],
  },
  {
    id: 'device-nodes',
    label: 'Device Nodes',
    layer: 'endpoint',
    evidenceClass: 'PROPOSED',
    x: 420,
    y: 670,
    description:
      'Candidate host endpoints named in brief: HPAIO, Samsung/Termux, Chromebook/Penguin, Optiplex.',
    matchedArtifacts: [],
  },
];

export const INITIAL_CORE_FUSION_EDGES: CoreFusionEdge[] = [
  {
    id: 'cf-1',
    from: 'gaiaswindow',
    to: 'nexus-core',
    relation: 'ui_invokes',
    evidenceClass: 'PROPOSED',
    mechanism: 'Awaiting import/IPC proof in /Nexus_Core/GaiasWindow_Complete/',
  },
  {
    id: 'cf-2',
    from: 'nexus-core',
    to: 'omnikernel',
    relation: 'kernel_substrate',
    evidenceClass: 'PROPOSED',
    mechanism: 'Unverified whether OmniKernel is separate historical system or integrated dependency',
  },
  {
    id: 'cf-3',
    from: 'nexus-core',
    to: 'synapse',
    relation: 'routes_via',
    evidenceClass: 'PROPOSED',
    mechanism: 'Requires code imports or IPC schema linking Nexus Core to SYNAPSE',
  },
  {
    id: 'cf-4',
    from: 'synapse',
    to: 'gaia-llm',
    relation: 'dispatches_adapter',
    evidenceClass: 'PROPOSED',
    mechanism: 'Requires provider/model routing config or adapter code',
  },
  {
    id: 'cf-5',
    from: 'synapse',
    to: 'irdatabase',
    relation: 'logs_telemetry',
    evidenceClass: 'PROPOSED',
    mechanism: 'Requires SQL queries or ORM schema referencing IRDatabase tables',
  },
  {
    id: 'cf-6',
    from: 'nexus-core',
    to: 'memory-fabric',
    relation: 'reads_writes_engrams',
    evidenceClass: 'PROPOSED',
    mechanism: 'Requires Memory Fabric / engram module imports or DB table references',
  },
  {
    id: 'cf-7',
    from: 'memory-fabric',
    to: 'irdatabase',
    relation: 'indexes_provenance',
    evidenceClass: 'PROPOSED',
    mechanism: 'Relational link via memory_segments.origin_node_id and provenance_records.segment_id',
  },
  {
    id: 'cf-8',
    from: 'memory-fabric',
    to: 'securefs',
    relation: 'snapshots_state',
    evidenceClass: 'PROPOSED',
    mechanism: 'Requires snapshot/rollback script or SecureFS integration evidence',
  },
  {
    id: 'cf-9',
    from: 'sovereign-link',
    to: 'securefs',
    relation: 'verifies_integrity',
    evidenceClass: 'PROPOSED',
    mechanism: 'Requires verify-sovereign-link.sh SHA-256 verification evidence',
  },
  {
    id: 'cf-10',
    from: 'sovereign-link',
    to: 'irdatabase',
    relation: 'records_sync_ledger',
    evidenceClass: 'PROPOSED',
    mechanism: 'Requires sync_sessions / ledger / .jsonl provenance logs',
  },
  {
    id: 'cf-11',
    from: 'sovereign-link',
    to: 'device-nodes',
    relation: 'synchronizes_endpoints',
    evidenceClass: 'PROPOSED',
    mechanism: 'Requires ADB/SSH/rsync/rclone endpoint configuration in historical scripts',
  },
];

export const INITIAL_LINEAGE_ENTRIES: LineageEntry[] = [
  {
    id: 'lin-baseline-audit',
    stage: 'VALIDATION',
    timestamp: '2026-12-04T16:08:31-08:00',
    sourceArtifact: 'Workspace Inventory Inspection',
    exactPath: '/app/applet (starter template only)',
    gitSha: 'NO_GIT_REPO',
    component: 'Forensic Intake',
    evidenceClass: 'VERIFIED',
    predecessor: 'None (initial snapshot)',
    successor: 'Awaiting historical Nexus/GAIA artifact ingestion',
    finding:
      'Read-only inspection confirmed zero historical Nexus, GAIA, Sovereign Link, IRDatabase, or .git artifacts were supplied in the initial workspace.',
  },
  {
    id: 'lin-proposed-irdb',
    stage: 'DESIGN',
    timestamp: '2026-12-04T16:08:31-08:00',
    sourceArtifact: 'IRDatabase Reference Telemetry ERD',
    exactPath: 'src/data/irDatabaseSchema.ts',
    gitSha: 'UNTRACKED_DESIGN',
    component: 'IRDatabase Schema',
    evidenceClass: 'PROPOSED',
    predecessor: 'Forensic brief telemetry requirements',
    successor: 'Schema verification upon .db/.sqlite/.sql ingestion',
    finding:
      'Constructed 11-table relational telemetry ERD (nodes, devices, identities, routing_policies, memory_segments, sync_sessions, events, artifacts, snapshots, rollback_points, provenance_records) with strict PII/credential redaction.',
  },
  {
    id: 'lin-zenith-bridge-reported',
    stage: 'RECORD',
    timestamp: '2026-12-04T23:47:44-08:00',
    sourceArtifact: 'GAIA/NEXUS Memory Bridge Report (Unverified External Claim)',
    exactPath: 'bridge://gaia-nexus/zenith-recovery-index',
    gitSha: '0da8e1ae7f91',
    component: 'ZENITH Source Recovery & Core Fusion Gate',
    evidenceClass: 'REPORTED',
    predecessor: 'ZENITH Recovery Archive (SHA-256 56fcedee...5b30)',
    successor: 'Independent source audit of remaining 42 of 62 artifacts',
    finding:
      'Memory Bridge reports 56 attributed records, append-only head 0da8e1ae7f919880876cb3f5dfc17e94c8f30af9cd0d8c868a161ef35c4da0ce, and 62 artifacts / 115 blocks (20 promoted). Core Fusion remains UNCERTIFIED pending independent source verification.',
  },
];
