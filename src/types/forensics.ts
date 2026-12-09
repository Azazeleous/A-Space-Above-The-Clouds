export type EvidenceClass =
  | 'VERIFIED'
  | 'OBSERVED'
  | 'REPORTED'
  | 'INFERRED'
  | 'PROPOSED';

export type LineageStage =
  | 'ORIGIN'
  | 'RECORD'
  | 'DESIGN'
  | 'IMPLEMENTATION'
  | 'INTEGRATION'
  | 'OPERATION'
  | 'REVISION'
  | 'VALIDATION'
  | 'ARCHIVAL';

export type RedactionCategory =
  | 'CREDENTIAL'
  | 'API_KEY'
  | 'OAUTH_TOKEN'
  | 'PRIVATE_KEY'
  | 'PII'
  | 'COOKIE'
  | 'SSN';

export type ErdCluster =
  | 'topology'
  | 'memory'
  | 'telemetry'
  | 'provenance'
  | 'recovery';

export interface ErdColumn {
  name: string;
  dataType: string;
  isPrimaryKey?: boolean;
  isForeignKey?: boolean;
  references?: {
    table: string;
    column: string;
  };
  nullable?: boolean;
  indexed?: boolean;
  redacted?: RedactionCategory;
  description: string;
}

export interface ErdTable {
  id: string;
  name: string;
  cluster: ErdCluster;
  evidenceClass: EvidenceClass;
  sourceArtifact?: string;
  summary: string;
  telemetryRole: string;
  x: number;
  y: number;
  width: number;
  columns: ErdColumn[];
}

export interface ErdRelationship {
  id: string;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  cardinality: '1:N' | 'N:1' | '1:1' | '0..1:N';
  label: string;
  evidenceClass: EvidenceClass;
  telemetrySemantics: string;
}

export interface KeywordHit {
  term: string;
  lineNumber: number;
  snippet: string;
  redactionCount: number;
}

export interface ParsedSqlTable {
  tableName: string;
  sourcePath: string;
  columns: {
    name: string;
    dataType: string;
    isPrimaryKey: boolean;
    isForeignKey: boolean;
    referencesTable?: string;
    redacted?: RedactionCategory;
  }[];
}

export interface GitEvidenceRecord {
  sourcePath: string;
  headRef?: string;
  commits: {
    sha: string;
    parentSha?: string;
    timestamp?: string;
    summary: string;
  }[];
}

export type SensitivityLevel =
  | 'PUBLIC'
  | 'INTERNAL'
  | 'SENSITIVE_REDACTED'
  | 'RESTRICTED_SECRET_DETECTED';

export interface ScannedArtifact {
  id: string;
  path: string;
  name: string;
  extension: string;
  mimeType?: string;
  byteSize: number;
  lastModifiedIso: string;
  createdIso?: string;
  sha256: string;
  driveFileId?: string;
  driveSha256Match?: boolean;
  sourceOrigin?: 'local' | 'google_drive';
  evidenceClass: EvidenceClass;
  sensitivity: SensitivityLevel;
  redactionCount: number;
  isEnclave?: boolean;
  isHidden?: boolean;
  isCritical?: boolean;
  extractedReferences?: string[];
  excerptPreview?: string;
  keywordHits: KeywordHit[];
  matchedTargets: string[];
  extractedTables: ParsedSqlTable[];
  gitEvidence?: GitEvidenceRecord;
  isWorkspaceBaseline?: boolean;
  notes: string;
}

export interface SovereignLinkDetermination {
  index: number;
  question: string;
  finding: string;
  evidenceClass: EvidenceClass | 'MISSING';
  implementationState:
    | 'IMPLEMENTED'
    | 'CONFIGURED'
    | 'DOCUMENTED'
    | 'SIMULATED'
    | 'PROPOSED'
    | 'UNVERIFIED';
  citations: string[];
}

export interface CoreFusionNode {
  id: string;
  label: string;
  layer: 'core' | 'bridge' | 'memory' | 'routing' | 'endpoint';
  evidenceClass: EvidenceClass;
  x: number;
  y: number;
  description: string;
  matchedArtifacts: string[];
}

export interface CoreFusionEdge {
  id: string;
  from: string;
  to: string;
  relation: string;
  evidenceClass: EvidenceClass;
  mechanism: string;
}

export interface MissingEvidenceItem {
  id: string;
  target: string;
  category:
    | 'Documentation'
    | 'Directory Tree'
    | 'Bootstrap / Verification Script'
    | 'Database / IR Schema'
    | 'Manifest / Ledger'
    | 'Git Provenance';
  status: 'MISSING' | 'OBSERVED' | 'VERIFIED';
  matchedPath?: string;
  sha256?: string;
  requiredToVerify: string;
}

export interface LineageEntry {
  id: string;
  stage: LineageStage;
  timestamp: string;
  sourceArtifact: string;
  exactPath: string;
  gitSha: string;
  component: string;
  evidenceClass: EvidenceClass;
  predecessor: string;
  successor: string;
  finding: string;
}

export interface DocumentDependencyEdge {
  id: string;
  sourceId: string;
  sourcePath: string;
  targetPath: string;
  targetArtifactId?: string;
  resolved: boolean;
  referenceText: string;
}

export interface ProjectWorkstream {
  id: string;
  name: string;
  artifactIds: string[];
  enclaveCount: number;
  hiddenCount: number;
  criticalCount: number;
  missingDeps: string[];
}

export interface GeneratedProjectFile {
  path: string;
  language: string;
  summary: string;
  content: string;
}

export type SpriteKey =
  | 'enclave'
  | 'core'
  | 'bridge'
  | 'database'
  | 'script'
  | 'media'
  | 'agent'
  | 'artifact'
  | 'warning';

export interface CustomSpriteSheet {
  id: string;
  name: string;
  imageUrl: string;
  cols: number;
  rows: number;
}

export interface MindMapNode {
  id: string;
  label: string;
  spriteKey: SpriteKey;
  customSprite?: {
    sheetId: string;
    col: number;
    row: number;
  };
  x: number;
  y: number;
  category: string;
  notes: string;
  linkedArtifactPath?: string;
  linkedMediaId?: string;
}

export interface MindMapEdge {
  id: string;
  from: string;
  to: string;
  label: string;
}

export interface MediaAsset {
  id: string;
  name: string;
  mimeType: string;
  kind: 'image' | 'audio' | 'video' | 'diagram';
  source: 'local' | 'google_drive' | 'generated';
  previewUrl?: string;
  driveFileId?: string;
  byteSize: number;
  sha256?: string;
  tags: string[];
  addedUtc: string;
}

export interface PublicationChapter {
  id: string;
  title: string;
  slug: string;
  sourceTag: string;
  markdown: string;
  attachedMediaIds: string[];
}

export interface BookMetadata {
  title: string;
  subtitle: string;
  author: string;
  version: string;
  identifier: string;
  description: string;
}

export interface SerializedAiSession {
  id: string;
  provider: 'ChatGPT' | 'Gemini' | 'Claude' | 'Ollama' | 'Other';
  title: string;
  capturedUtc: string;
  sha256: string;
  turnCount: number;
  redactionCount: number;
  captureMethod: 'screen_capture' | 'json_import' | 'transcript_paste' | 'stagehand';
  redactedTranscript: string;
  linkedProject?: string;
}

export interface ZenithBridgeAnchor {
  reportedRecordsCount: number;
  ledgerChainClaim: string;
  ledgerHeadSha256: string;
  zenithIndexArtifacts: number;
  zenithIndexBlocks: number;
  recoveryArchiveSha256: string;
  promotedDetailedCount: number;
  unpromotedRemainingCount: number;
  evidenceClass: 'REPORTED' | 'VERIFIED';
}

export interface ZenithQuestionItem {
  code: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';
  question: string;
  finding: string;
  evidenceClass: EvidenceClass | 'MISSING';
  supportingArtifacts: string[];
}

export type ActiveTab =
  | 'gaiassoul'
  | 'workspace-hub'
  | 'cloud-discovery'
  | 'cloud-enclave'
  | 'bitcoin-miner'
  | 'enclave-drive'
  | 'drive-audit'
  | 'pipeline'
  | 'erd'
  | 'xjterm'
  | 'mindmap'
  | 'publisher'
  | 'notebook-compiler'
  | 'doc-lab'
  | 'gemini-lab'
  | 'three-arena'
  | 'memory-capsule'
  | 'package-manager'
  | 'sovereign-link'
  | 'core-fusion'
  | 'missing-evidence'
  | 'manifest-lineage';
