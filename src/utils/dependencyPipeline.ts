import {
  DocumentDependencyEdge,
  ProjectWorkstream,
  ScannedArtifact,
} from '../types/forensics';

export interface DependencyPipelineModel {
  edges: DocumentDependencyEdge[];
  workstreams: ProjectWorkstream[];
  enclaveArtifacts: ScannedArtifact[];
  hiddenArtifacts: ScannedArtifact[];
  criticalArtifacts: ScannedArtifact[];
  unresolvedReferences: { reference: string; requiredBy: string[] }[];
}

function inferProjectGroup(artifact: ScannedArtifact): string {
  const lower = artifact.path.toLowerCase();
  if (artifact.isEnclave || /enclave|securefs|vault/i.test(lower)) {
    return 'Enclave & SecureFS Core';
  }
  if (/sovereign[-_ ]link|bootstrap|rsync|rclone/i.test(lower)) {
    return 'Sovereign Link Bridge';
  }
  if (/irdatabase|\.sqlite|\.db|\.sql|ledger|provenance/i.test(lower)) {
    return 'IRDatabase & Telemetry Ledger';
  }
  if (/gaiaswindow|gaia-llm|synapse|fusion/i.test(lower)) {
    return 'Core Fusion & SYNAPSE';
  }
  if (/nexus_core|nexus-bridge|omnikernel|memory|engram/i.test(lower)) {
    return 'Nexus Core & Memory Fabric';
  }

  // Fall back to top-level directory name in Drive / local path
  const cleaned = artifact.path.replace(/^gdrive:\/\//i, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return parts[0] === 'My Drive' && parts[1] ? parts[1] : parts[0];
  }
  return 'General Drive Corpus';
}

export function buildDependencyPipeline(
  artifacts: ScannedArtifact[]
): DependencyPipelineModel {
  const byLowerName = new Map<string, ScannedArtifact>();
  const byLowerPath = new Map<string, ScannedArtifact>();

  for (const a of artifacts) {
    byLowerName.set(a.name.toLowerCase(), a);
    byLowerPath.set(a.path.toLowerCase(), a);
  }

  const edges: DocumentDependencyEdge[] = [];
  const unresolvedMap = new Map<string, Set<string>>();

  for (const artifact of artifacts) {
    const refs = artifact.extractedReferences ?? [];
    for (let idx = 0; idx < refs.length; idx += 1) {
      const ref = refs[idx];
      const normalized = ref.replace(/^\.\//, '').replace(/\\/g, '/').toLowerCase();
      const baseName = normalized.split('/').pop() || normalized;

      let matched =
        byLowerName.get(baseName) ||
        byLowerPath.get(normalized) ||
        artifacts.find((cand) => cand.path.toLowerCase().endsWith(`/${normalized}`));

      if (matched && matched.id === artifact.id) {
        matched = undefined;
      }

      edges.push({
        id: `dep-${artifact.id}-${idx}`,
        sourceId: artifact.id,
        sourcePath: artifact.path,
        targetPath: matched ? matched.path : ref,
        targetArtifactId: matched?.id,
        resolved: Boolean(matched),
        referenceText: ref,
      });

      if (!matched) {
        if (!unresolvedMap.has(ref)) unresolvedMap.set(ref, new Set());
        unresolvedMap.get(ref)!.add(artifact.path);
      }
    }
  }

  // Group into project workstreams
  const streamMap = new Map<string, ScannedArtifact[]>();
  for (const artifact of artifacts) {
    const group = inferProjectGroup(artifact);
    if (!streamMap.has(group)) streamMap.set(group, []);
    streamMap.get(group)!.push(artifact);
  }

  const workstreams: ProjectWorkstream[] = Array.from(streamMap.entries())
    .map(([name, groupArtifacts], idx) => {
      const ids = new Set(groupArtifacts.map((a) => a.id));
      const missingDeps = Array.from(
        new Set(
          edges
            .filter((e) => ids.has(e.sourceId) && !e.resolved)
            .map((e) => e.referenceText)
        )
      );

      // Order documents by workflow role: schemas/enclaves -> core code -> scripts -> docs/manifests
      const stageScore = (a: ScannedArtifact) => {
        if (a.extractedTables.length > 0 || ['sql', 'sqlite', 'db'].includes(a.extension)) return 0;
        if (a.isEnclave) return 1;
        if (['ts', 'tsx', 'js', 'py'].includes(a.extension)) return 2;
        if (['sh', 'bash'].includes(a.extension)) return 3;
        if (['json', 'yaml', 'yml', 'meta', 'jsonl'].includes(a.extension)) return 4;
        return 5;
      };

      const ordered = [...groupArtifacts].sort((a, b) => stageScore(a) - stageScore(b));

      return {
        id: `ws-${idx}`,
        name,
        artifactIds: ordered.map((a) => a.id),
        enclaveCount: ordered.filter((a) => a.isEnclave).length,
        hiddenCount: ordered.filter((a) => a.isHidden).length,
        criticalCount: ordered.filter((a) => a.isCritical).length,
        missingDeps,
      };
    })
    .sort((a, b) => b.enclaveCount - a.enclaveCount || b.artifactIds.length - a.artifactIds.length);

  return {
    edges,
    workstreams,
    enclaveArtifacts: artifacts.filter((a) => a.isEnclave),
    hiddenArtifacts: artifacts.filter((a) => a.isHidden),
    criticalArtifacts: artifacts.filter((a) => a.isCritical),
    unresolvedReferences: Array.from(unresolvedMap.entries()).map(
      ([reference, requiredBy]) => ({
        reference,
        requiredBy: Array.from(requiredBy),
      })
    ),
  };
}
