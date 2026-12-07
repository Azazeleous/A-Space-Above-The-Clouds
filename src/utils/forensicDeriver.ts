import {
  INITIAL_CORE_FUSION_EDGES,
  INITIAL_CORE_FUSION_NODES,
  INITIAL_LINEAGE_ENTRIES,
  INITIAL_MISSING_EVIDENCE,
  INITIAL_SOVEREIGN_LINK_MATRIX,
} from '../data/forensicBaseline';
import {
  CoreFusionEdge,
  CoreFusionNode,
  ErdRelationship,
  ErdTable,
  LineageEntry,
  MissingEvidenceItem,
  ScannedArtifact,
  SovereignLinkDetermination,
} from '../types/forensics';

export interface DerivedForensicState {
  missingEvidence: MissingEvidenceItem[];
  sovereignLinkMatrix: SovereignLinkDetermination[];
  coreFusionNodes: CoreFusionNode[];
  coreFusionEdges: CoreFusionEdge[];
  lineageEntries: LineageEntry[];
  discoveredEndpoints: {
    label: string;
    artifacts: string[];
    transports: string[];
  }[];
  totalRedactions: number;
  totalKeywordHits: number;
}

const HOST_TERMS = ['HPAIO', 'Samsung', 'Termux', 'Chromebook', 'Penguin', 'Optiplex', 'GAIASWINDOW', 'Google Drive', 'OneDrive'];
const TRANSPORT_TERMS = ['ADB', 'rsync', 'scp', 'ssh', 'rclone', 'USB'];

export function deriveForensicState(
  artifacts: ScannedArtifact[]
): DerivedForensicState {
  const totalRedactions = artifacts.reduce((acc, a) => acc + a.redactionCount, 0);
  const totalKeywordHits = artifacts.reduce(
    (acc, a) => acc + a.keywordHits.length,
    0
  );

  // 1. Update Missing-Evidence checklist
  const missingEvidence: MissingEvidenceItem[] = INITIAL_MISSING_EVIDENCE.map(
    (item) => {
      const matched = artifacts.find((a) => a.matchedTargets.includes(item.id));
      if (!matched) return item;
      return {
        ...item,
        status:
          matched.gitEvidence && matched.gitEvidence.commits.length > 0
            ? 'VERIFIED'
            : 'OBSERVED',
        matchedPath: matched.path,
        sha256: matched.sha256,
      };
    }
  );

  // Helper to collect artifacts mentioning any of a list of terms
  const findHits = (terms: string[]) => {
    const lowerSet = new Set(terms.map((t) => t.toLowerCase()));
    return artifacts
      .map((a) => ({
        artifact: a,
        hits: a.keywordHits.filter((h) => lowerSet.has(h.term.toLowerCase())),
      }))
      .filter((entry) => entry.hits.length > 0);
  };

  // 2. Derive Sovereign Link 12-point matrix
  const slHits = findHits(['Sovereign Link', 'sovereign-link']);
  const hostHits = findHits(HOST_TERMS);
  const transportHits = findHits(TRANSPORT_TERMS);
  const hashHits = findHits(['sha256', 'manifest']);
  const recoveryHits = findHits(['snapshot', 'rollback', 'SecureFS']);
  const ledgerHits = findHits(['ledger', 'provenance', 'irdatabase', 'IRDatabase']);
  const gitArtifacts = artifacts.filter(
    (a) => a.gitEvidence && a.gitEvidence.commits.length > 0
  );

  const sovereignLinkMatrix: SovereignLinkDetermination[] =
    INITIAL_SOVEREIGN_LINK_MATRIX.map((row) => {
      if (artifacts.length === 0) return row;

      switch (row.index) {
        case 1: {
          if (slHits.length === 0) return row;
          const sorted = [...slHits].sort((a, b) =>
            a.artifact.lastModifiedIso.localeCompare(b.artifact.lastModifiedIso)
          );
          const earliest = sorted[0];
          const isDoc = earliest.artifact.extension === 'md' || earliest.artifact.extension === 'txt';
          return {
            ...row,
            finding: `Observed in ${earliest.artifact.path} (line ${earliest.hits[0].lineNumber}, SHA-256 ${earliest.artifact.sha256.slice(0, 12)}...). ${slHits.length} artifact(s) reference Sovereign Link.`,
            evidenceClass: isDoc ? 'REPORTED' : 'OBSERVED',
            implementationState: isDoc ? 'DOCUMENTED' : 'CONFIGURED',
            citations: slHits.slice(0, 4).map((h) => `${h.artifact.path}:${h.hits[0].lineNumber}`),
          };
        }
        case 2: {
          if (gitArtifacts.length > 0) {
            const firstCommit = gitArtifacts[0].gitEvidence!.commits[0];
            return {
              ...row,
              finding: `Git reflog commit ${firstCommit.sha.slice(0, 10)} recorded at ${firstCommit.timestamp ?? 'unknown UTC'} (${gitArtifacts[0].path}).`,
              evidenceClass: 'VERIFIED',
              implementationState: 'IMPLEMENTED',
              citations: [gitArtifacts[0].path],
            };
          }
          if (slHits.length > 0) {
            const earliest = [...slHits].sort((a, b) =>
              a.artifact.lastModifiedIso.localeCompare(b.artifact.lastModifiedIso)
            )[0];
            return {
              ...row,
              finding: `Filesystem mtime observed as ${earliest.artifact.lastModifiedIso} on ${earliest.artifact.path}; no .git history supplied so creation date cannot be verified solely from copied mtime.`,
              evidenceClass: 'OBSERVED',
              implementationState: 'UNVERIFIED',
              citations: [earliest.artifact.path],
            };
          }
          return row;
        }
        case 3:
        case 4: {
          if (hostHits.length === 0) return row;
          const foundHosts = Array.from(
            new Set(hostHits.flatMap((h) => h.hits.map((k) => k.term)))
          );
          return {
            ...row,
            finding: `Candidate endpoint references observed (${foundHosts.join(', ')}) across ${hostHits.length} file(s). Confirm source vs. destination direction from executable script arguments.`,
            evidenceClass: 'OBSERVED',
            implementationState: 'CONFIGURED',
            citations: hostHits.slice(0, 4).map((h) => `${h.artifact.path}:${h.hits[0].lineNumber}`),
          };
        }
        case 5: {
          if (transportHits.length === 0) return row;
          const foundTransports = Array.from(
            new Set(transportHits.flatMap((h) => h.hits.map((k) => k.term)))
          );
          const hasScript = transportHits.some((h) =>
            ['sh', 'bash', 'py', 'ts', 'js'].includes(h.artifact.extension)
          );
          return {
            ...row,
            finding: `Transport keywords detected: ${foundTransports.join(', ')}. ${hasScript ? 'Found inside script/source file(s) (not executed during read-only audit).' : 'Found in documentation/config only.'}`,
            evidenceClass: hasScript ? 'OBSERVED' : 'REPORTED',
            implementationState: hasScript ? 'IMPLEMENTED' : 'DOCUMENTED',
            citations: transportHits
              .slice(0, 4)
              .map((h) => `${h.artifact.path}:${h.hits[0].lineNumber}`),
          };
        }
        case 9: {
          if (hashHits.length === 0) return row;
          return {
            ...row,
            finding: `Integrity/hash references (${Array.from(new Set(hashHits.flatMap((h) => h.hits.map((k) => k.term)))).join(', ')}) observed in ${hashHits.length} file(s).`,
            evidenceClass: 'OBSERVED',
            implementationState: 'CONFIGURED',
            citations: hashHits.slice(0, 4).map((h) => `${h.artifact.path}:${h.hits[0].lineNumber}`),
          };
        }
        case 10: {
          if (recoveryHits.length === 0) return row;
          return {
            ...row,
            finding: `Snapshot/rollback references observed in ${recoveryHits.length} file(s); runtime execution not established without verified logs.`,
            evidenceClass: 'OBSERVED',
            implementationState: 'DOCUMENTED',
            citations: recoveryHits
              .slice(0, 4)
              .map((h) => `${h.artifact.path}:${h.hits[0].lineNumber}`),
          };
        }
        case 11: {
          if (ledgerHits.length === 0) return row;
          return {
            ...row,
            finding: `Ledger / provenance / IRDatabase references observed across ${ledgerHits.length} supplied artifact(s).`,
            evidenceClass: 'OBSERVED',
            implementationState: 'CONFIGURED',
            citations: ledgerHits
              .slice(0, 4)
              .map((h) => `${h.artifact.path}:${h.hits[0].lineNumber}`),
          };
        }
        case 12: {
          const scriptCount = artifacts.filter((a) =>
            ['sh', 'bash', 'py', 'ts', 'js'].includes(a.extension)
          ).length;
          const dbCount = artifacts.filter((a) => a.extractedTables.length > 0).length;
          return {
            ...row,
            finding: `Read-only scan ingested ${artifacts.length} artifact(s) (${scriptCount} script/source, ${dbCount} DB schema). Static code/config presence is OBSERVED; live execution requires log or Git proof.`,
            evidenceClass: gitArtifacts.length > 0 ? 'VERIFIED' : 'OBSERVED',
            implementationState: scriptCount > 0 ? 'IMPLEMENTED' : 'DOCUMENTED',
            citations: artifacts.slice(0, 4).map((a) => a.path),
          };
        }
        default:
          return row;
      }
    });

  // 3. Derive Core Fusion nodes & edges
  const nodeTermMap: Record<string, string[]> = {
    'nexus-core': ['Nexus_Core', 'NEXUS_CORE_README', 'nexus-bridge', 'core fusion', 'fusion'],
    omnikernel: ['OmniKernel'],
    gaiaswindow: ['GAIASWINDOW', 'GaiasWindow'],
    synapse: ['SYNAPSE'],
    'gaia-llm': ['gaia-llm', 'ADAM', 'Aether', 'Resonance', 'Kairo', 'NexusAura'],
    irdatabase: ['irdatabase', 'IRDatabase'],
    'memory-fabric': ['Memory Fabric', 'engram'],
    securefs: ['SecureFS', 'snapshot', 'rollback', 'sha256'],
    'sovereign-link': ['Sovereign Link', 'sovereign-link', 'rsync', 'scp', 'rclone'],
    'device-nodes': HOST_TERMS,
  };

  const coreFusionNodes: CoreFusionNode[] = INITIAL_CORE_FUSION_NODES.map((node) => {
    const terms = nodeTermMap[node.id] ?? [];
    const matched = findHits(terms).map((h) => h.artifact.path);
    const dbMatched =
      node.id === 'irdatabase'
        ? artifacts.filter((a) => a.extractedTables.length > 0).map((a) => a.path)
        : [];
    const uniqueMatched = Array.from(new Set([...matched, ...dbMatched]));

    if (uniqueMatched.length === 0) return node;
    return {
      ...node,
      evidenceClass: 'OBSERVED',
      matchedArtifacts: uniqueMatched,
    };
  });

  const observedNodeIds = new Set(
    coreFusionNodes
      .filter((n) => n.evidenceClass === 'OBSERVED' || n.evidenceClass === 'VERIFIED')
      .map((n) => n.id)
  );

  const coreFusionEdges: CoreFusionEdge[] = INITIAL_CORE_FUSION_EDGES.map((edge) => {
    if (observedNodeIds.has(edge.from) && observedNodeIds.has(edge.to)) {
      return {
        ...edge,
        evidenceClass: 'INFERRED',
        mechanism:
          'Both endpoints observed in supplied artifacts; verify direct import/IPC call path before marking VERIFIED.',
      };
    }
    return edge;
  });

  // 4. Derive discovered endpoints map
  const discoveredEndpoints = HOST_TERMS.map((host) => {
    const matched = findHits([host]);
    const transports = Array.from(
      new Set(
        matched.flatMap((m) =>
          m.artifact.keywordHits
            .filter((k) =>
              TRANSPORT_TERMS.some(
                (t) => t.toLowerCase() === k.term.toLowerCase()
              )
            )
            .map((k) => k.term)
        )
      )
    );
    return {
      label: host,
      artifacts: matched.map((m) => m.artifact.path),
      transports,
    };
  });

  // 5. Build Chronological Lineage entries
  const dynamicLineage: LineageEntry[] = artifacts
    .filter((a) => a.keywordHits.length > 0 || a.extractedTables.length > 0 || a.gitEvidence)
    .sort((a, b) => a.lastModifiedIso.localeCompare(b.lastModifiedIso))
    .map((a, idx) => {
      const stage = a.gitEvidence
        ? 'RECORD'
        : a.extractedTables.length > 0
          ? 'OPERATION'
          : ['sh', 'py', 'ts', 'js'].includes(a.extension)
            ? 'IMPLEMENTATION'
            : a.extension === 'md'
              ? 'DESIGN'
              : 'ARCHIVAL';

      const component = a.extractedTables.length > 0
        ? 'IRDatabase'
        : a.keywordHits[0]?.term || 'Historical Artifact';

      return {
        id: `lin-scan-${a.id}`,
        stage,
        timestamp: a.gitEvidence?.commits[0]?.timestamp || a.lastModifiedIso,
        sourceArtifact: a.name,
        exactPath: a.path,
        gitSha: a.gitEvidence?.commits[0]?.sha || 'NOT_SUPPLIED',
        component,
        evidenceClass: a.evidenceClass,
        predecessor: idx === 0 ? 'Initial Intake' : artifacts[idx - 1]?.name || 'Prior artifact',
        successor: 'Canonical Manifest',
        finding: `${a.notes} Matched ${a.keywordHits.length} lexicon hit(s); ${a.redactionCount} sensitive pattern(s) redacted.`,
      };
    });

  return {
    missingEvidence,
    sovereignLinkMatrix,
    coreFusionNodes,
    coreFusionEdges,
    lineageEntries: [...INITIAL_LINEAGE_ENTRIES, ...dynamicLineage],
    discoveredEndpoints,
    totalRedactions,
    totalKeywordHits,
  };
}

export function buildForensicMarkdownReport(
  artifacts: ScannedArtifact[],
  derived: DerivedForensicState,
  tables: ErdTable[],
  relationships: ErdRelationship[]
): string {
  const lines: string[] = [
    '# NEXUS / SOVEREIGN LINK — FORENSIC LINEAGE & IRDATABASE REPORT',
    '',
    `Generated UTC: ${new Date().toISOString()}`,
    `Mode: Read-only forensic inspection (zero files modified or executed; all detected secrets/PII redacted)`,
    '',
    '## 1. IRDatabase Telemetry Schema Summary',
    `- Tables modeled: ${tables.length}`,
    `- Foreign-key relationships: ${relationships.length}`,
    `- Redacted PII/credential columns: ${tables.reduce((acc, t) => acc + t.columns.filter((c) => Boolean(c.redacted)).length, 0)}`,
    '',
    '| Table | Cluster | Classification | PK | FK Count | Redacted Columns |',
    '| :--- | :--- | :--- | :--- | ---: | :--- |',
    ...tables.map((t) => {
      const pk = t.columns.find((c) => c.isPrimaryKey)?.name ?? 'none';
      const fks = t.columns.filter((c) => c.isForeignKey).length;
      const redacted = t.columns
        .filter((c) => c.redacted)
        .map((c) => `${c.name} [${c.redacted}]`)
        .join(', ');
      return `| \`${t.name}\` | ${t.cluster} | ${t.evidenceClass} | \`${pk}\` | ${fks} | ${redacted || 'None'} |`;
    }),
    '',
    '## A. Sovereign Link 12-Point Determination Matrix',
    '| # | Determination | Classification | State | Finding |',
    '| ---: | :--- | :--- | :--- | :--- |',
    ...derived.sovereignLinkMatrix.map(
      (r) =>
        `| ${r.index} | ${r.question} | ${r.evidenceClass} | ${r.implementationState} | ${r.finding} |`
    ),
    '',
    '## B. Core Fusion Dependency Graph',
    '| Source | Relation | Target | Classification | Evidence / Mechanism |',
    '| :--- | :--- | :--- | :--- | :--- |',
    ...derived.coreFusionEdges.map(
      (e) =>
        `| ${e.from} | \`${e.relation}\` | ${e.to} | ${e.evidenceClass} | ${e.mechanism} |`
    ),
    '',
    '## C. Missing-Evidence Report',
    '| Target Artifact / Path | Category | Status | Matched Path |',
    '| :--- | :--- | :--- | :--- |',
    ...derived.missingEvidence.map(
      (m) =>
        `| \`${m.target}\` | ${m.category} | ${m.status} | ${m.matchedPath ?? 'Not supplied'} |`
    ),
    '',
    '## D. Canonical Artifact Manifest (SHA-256)',
    artifacts.length === 0
      ? '_No historical Nexus/GAIA artifacts have been ingested yet. Load local files via the Read-Only Forensic Scanner to populate SHA-256 digests._'
      : [
          '| Path | SHA-256 | Bytes | Modified UTC | Classification | Sensitivity | Redactions |',
          '| :--- | :--- | ---: | :--- | :--- | :--- | ---: |',
          ...artifacts.map(
            (a) =>
              `| \`${a.path}\` | \`${a.sha256}\` | ${a.byteSize} | ${a.lastModifiedIso} | ${a.evidenceClass} | ${a.sensitivity} | ${a.redactionCount} |`
          ),
        ].join('\n'),
  ];

  return lines.join('\n');
}
