import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Search, ShieldAlert, Upload } from 'lucide-react';
import {
  INITIAL_ZENITH_QUESTIONS,
  ZENITH_BRIDGE_ANCHOR,
} from '../data/forensicBaseline';
import { LineageEntry, LineageStage, ScannedArtifact } from '../types/forensics';

interface ManifestLineageViewProps {
  artifacts: ScannedArtifact[];
  lineage: LineageEntry[];
  onOpenIntake: () => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
}

const LINEAGE_STAGES: LineageStage[] = [
  'ORIGIN',
  'RECORD',
  'DESIGN',
  'IMPLEMENTATION',
  'INTEGRATION',
  'OPERATION',
  'REVISION',
  'VALIDATION',
  'ARCHIVAL',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ManifestLineageView: React.FC<ManifestLineageViewProps> = ({
  artifacts,
  lineage,
  onOpenIntake,
  onExportMarkdown,
  onExportJson,
}) => {
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<LineageStage | 'ALL'>('ALL');
  const [expandedArtifactId, setExpandedArtifactId] = useState<string | null>(null);

  const archiveHashMatch = useMemo(
    () =>
      artifacts.find(
        (a) =>
          a.sha256.toLowerCase() ===
          ZENITH_BRIDGE_ANCHOR.recoveryArchiveSha256.toLowerCase()
      ) ?? null,
    [artifacts]
  );

  const ledgerHeadMatch = useMemo(
    () =>
      artifacts.find(
        (a) =>
          a.sha256.toLowerCase() ===
          ZENITH_BRIDGE_ANCHOR.ledgerHeadSha256.toLowerCase()
      ) ?? null,
    [artifacts]
  );

  const coreFusionCertified = Boolean(archiveHashMatch && ledgerHeadMatch);

  const handleExportMemoryBridgeReport = () => {
    const lines = [
      '# GAIA / NEXUS — ZENITH Source Recovery & Core Fusion Verification Report',
      '',
      `- Generated UTC: ${new Date().toISOString()}`,
      `- Core Fusion Certification Status: **${coreFusionCertified ? 'VERIFIED' : 'UNCERTIFIED'}**`,
      `- Audited Artifacts Loaded: ${artifacts.length}`,
      '',
      '## Memory Bridge Anchor Claims',
      '',
      `- Attributed Records: ${ZENITH_BRIDGE_ANCHOR.reportedRecordsCount} (${ZENITH_BRIDGE_ANCHOR.evidenceClass})`,
      `- Ledger Chain Claim: ${ZENITH_BRIDGE_ANCHOR.ledgerChainClaim}`,
      `- Reported Head SHA-256: \`${ZENITH_BRIDGE_ANCHOR.ledgerHeadSha256}\` — Match: ${ledgerHeadMatch ? `VERIFIED (${ledgerHeadMatch.path})` : 'NOT YET AUDITED'}`,
      `- ZENITH Recovery Index: ${ZENITH_BRIDGE_ANCHOR.zenithIndexArtifacts} artifacts / ${ZENITH_BRIDGE_ANCHOR.zenithIndexBlocks} blocks (${ZENITH_BRIDGE_ANCHOR.promotedDetailedCount} promoted, ${ZENITH_BRIDGE_ANCHOR.unpromotedRemainingCount} remaining)`,
      `- Recovery Archive SHA-256: \`${ZENITH_BRIDGE_ANCHOR.recoveryArchiveSha256}\` — Match: ${archiveHashMatch ? `VERIFIED (${archiveHashMatch.path})` : 'NOT YET AUDITED'}`,
      '',
      '## Investigation Questions A–J',
      '',
      '| Q | Question | Class | Current Determination |',
      '|---|---|---|---|',
      ...INITIAL_ZENITH_QUESTIONS.map(
        (q) => `| ${q.code} | ${q.question} | ${q.evidenceClass} | ${q.finding} |`
      ),
      '',
      '## Certification Gate',
      '',
      'Core Fusion remains **UNCERTIFIED** until primary source artifacts (`Nexus_Core`, `nexus-bridge`, `GaiasWindow_Complete`, sparsebundles, `GAIA_SOURCE_RECOVERY_V1`, `ZENITH SOVEREIGN CORE`, and `IRDatabase`) are independently hashed and verified.',
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zenith-memory-bridge-verification-report.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredLineage = useMemo(() => {
    return lineage.filter((entry) => {
      if (stageFilter !== 'ALL' && entry.stage !== stageFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        entry.sourceArtifact.toLowerCase().includes(q) ||
        entry.exactPath.toLowerCase().includes(q) ||
        entry.component.toLowerCase().includes(q) ||
        entry.finding.toLowerCase().includes(q)
      );
    });
  }, [lineage, stageFilter, search]);

  const filteredArtifacts = useMemo(() => {
    if (!search.trim()) return artifacts;
    const q = search.toLowerCase();
    return artifacts.filter(
      (a) =>
        a.path.toLowerCase().includes(q) ||
        a.sha256.toLowerCase().includes(q) ||
        a.keywordHits.some((k) => k.term.toLowerCase().includes(q))
    );
  }, [artifacts, search]);

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Output D. Chronological Lineage, ZENITH Verification & Canonical Manifest
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-mono tabular-nums">{artifacts.length} hashed artifact(s)</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{lineage.length} lineage record(s)</span>
            <span aria-hidden="true">·</span>
            <span>SHA-256 computed read-only in-browser via Web Crypto API</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportMemoryBridgeReport}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Memory Bridge Report (.md)</span>
          </button>
          <button
            type="button"
            onClick={onExportMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Full Report (.md)</span>
          </button>
          <button
            type="button"
            onClick={onExportJson}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Lineage Manifest (.json)</span>
          </button>
        </div>
      </div>

      {/* ZENITH Source Recovery & Core Fusion Certification Gate */}
      <section className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900">
              GAIA / NEXUS — ZENITH Source Recovery & Core Fusion Verification
            </h2>
            <p className="text-xs text-slate-600">
              Memory Bridge anchors are strictly classified <span className="font-mono font-medium text-slate-900">REPORTED</span> until independently matched against audited source SHA-256 digests.
            </p>
          </div>
          <div
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-mono font-semibold ${
              coreFusionCertified
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {coreFusionCertified ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5" />
            )}
            <span>CORE FUSION: {coreFusionCertified ? 'VERIFIED' : 'UNCERTIFIED'}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
            <div className="text-[11px] font-medium text-slate-500">Memory Bridge Records (REPORTED)</div>
            <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {ZENITH_BRIDGE_ANCHOR.reportedRecordsCount} attributed · {ZENITH_BRIDGE_ANCHOR.zenithIndexArtifacts} index / {ZENITH_BRIDGE_ANCHOR.zenithIndexBlocks} blocks
            </div>
            <div className="text-[11px] text-slate-600">
              {ZENITH_BRIDGE_ANCHOR.promotedDetailedCount} promoted · {ZENITH_BRIDGE_ANCHOR.unpromotedRemainingCount} remaining unpromoted
            </div>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-500">Ledger Head SHA-256</span>
              <span className={`font-mono font-medium ${ledgerHeadMatch ? 'text-emerald-700' : 'text-amber-700'}`}>
                {ledgerHeadMatch ? 'VERIFIED' : 'REPORTED'}
              </span>
            </div>
            <div className="font-mono text-[11px] text-slate-800 break-all">
              {ZENITH_BRIDGE_ANCHOR.ledgerHeadSha256}
            </div>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-500">Recovery Archive SHA-256</span>
              <span className={`font-mono font-medium ${archiveHashMatch ? 'text-emerald-700' : 'text-amber-700'}`}>
                {archiveHashMatch ? 'VERIFIED' : 'REPORTED'}
              </span>
            </div>
            <div className="font-mono text-[11px] text-slate-800 break-all">
              {ZENITH_BRIDGE_ANCHOR.recoveryArchiveSha256}
            </div>
          </div>
        </div>

        {/* Questions A-J Tracker */}
        <div className="border border-slate-200 rounded-md overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="py-2 px-3 font-medium w-10">Q</th>
                <th className="py-2 px-3 font-medium">Verification Question</th>
                <th className="py-2 px-3 font-medium w-28">Class</th>
                <th className="py-2 px-3 font-medium">Current Forensic Determination</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {INITIAL_ZENITH_QUESTIONS.map((q) => (
                <tr key={q.code} className="align-top hover:bg-slate-50/70">
                  <td className="py-2 px-3 font-mono font-semibold text-slate-900">{q.code}</td>
                  <td className="py-2 px-3 font-medium text-slate-900 min-w-[220px]">
                    {q.question}
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] text-amber-800 whitespace-nowrap">
                    {q.evidenceClass}
                  </td>
                  <td className="py-2 px-3 text-slate-600 leading-relaxed min-w-[260px]">
                    {q.finding}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Stage Filter & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          <button
            type="button"
            onClick={() => setStageFilter('ALL')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              stageFilter === 'ALL'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Stages
          </button>
          {LINEAGE_STAGES.map((stage) => (
            <button
              key={stage}
              type="button"
              onClick={() => setStageFilter(stage)}
              className={`px-2.5 py-1 text-xs font-mono rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                stageFilter === stage
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {stage}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search path, SHA-256, component..."
            className="w-64 pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
          />
        </div>
      </div>

      {/* Chronological Lineage Table */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          Chronological Lineage Ledger (ORIGIN → ARCHIVAL)
        </h2>
        <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="py-2.5 px-3 font-medium">Stage</th>
                <th className="py-2.5 px-3 font-medium">Date / Time</th>
                <th className="py-2.5 px-3 font-medium">Source Artifact & Path</th>
                <th className="py-2.5 px-3 font-medium">Git SHA</th>
                <th className="py-2.5 px-3 font-medium">Component</th>
                <th className="py-2.5 px-3 font-medium">Class</th>
                <th className="py-2.5 px-3 font-medium">Concise Finding</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredLineage.map((entry) => (
                <tr key={entry.id} className="align-top hover:bg-slate-50/70">
                  <td className="py-3 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                    {entry.stage}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {entry.timestamp.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-medium text-slate-900">{entry.sourceArtifact}</div>
                    <div className="font-mono text-[11px] text-slate-500 break-all">
                      {entry.exactPath}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">
                    {entry.gitSha.slice(0, 12)}
                  </td>
                  <td className="py-3 px-3 text-slate-800 whitespace-nowrap">
                    {entry.component}
                  </td>
                  <td className="py-3 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                    {entry.evidenceClass}
                  </td>
                  <td className="py-3 px-3 text-slate-600 leading-relaxed min-w-[260px]">
                    <div>{entry.finding}</div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      {entry.predecessor} → {entry.successor}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Canonical Artifact Manifest */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            Canonical SHA-256 Artifact Manifest
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {filteredArtifacts.length} file(s)
          </span>
        </div>

        {filteredArtifacts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-md p-8 text-center space-y-3">
            <div className="text-sm font-medium text-slate-900">
              No historical Nexus/GAIA artifacts loaded yet
            </div>
            <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
              Load a local Nexus/GAIA directory, shell scripts, Markdown specs, JSONL ledgers, .git metadata, or SQLite databases to compute read-only SHA-256 digests and redacted lexicon matches.
            </p>
            <button
              type="button"
              onClick={onOpenIntake}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Select Local Files or Folder</span>
            </button>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-3 font-medium">Exact Path</th>
                  <th className="py-2.5 px-3 font-medium">SHA-256 Digest</th>
                  <th className="py-2.5 px-3 font-medium text-right">Size</th>
                  <th className="py-2.5 px-3 font-medium">Sensitivity</th>
                  <th className="py-2.5 px-3 font-medium text-right">Hits / Redacted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredArtifacts.map((artifact) => {
                  const isExpanded = expandedArtifactId === artifact.id;
                  return (
                    <React.Fragment key={artifact.id}>
                      <tr
                        onClick={() =>
                          setExpandedArtifactId(isExpanded ? null : artifact.id)
                        }
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="py-2.5 px-3 font-mono text-slate-900">
                          <div>{artifact.path}</div>
                          <div className="text-[11px] text-slate-500">
                            mtime {artifact.lastModifiedIso.slice(0, 19).replace('T', ' ')} ·{' '}
                            {artifact.evidenceClass}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 break-all max-w-[260px]">
                          {artifact.sha256}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                          {formatBytes(artifact.byteSize)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          <span
                            className={
                              artifact.sensitivity === 'RESTRICTED_SECRET_DETECTED'
                                ? 'text-rose-700 font-medium'
                                : artifact.sensitivity === 'SENSITIVE_REDACTED'
                                  ? 'text-amber-700 font-medium'
                                  : 'text-slate-600'
                            }
                          >
                            {artifact.sensitivity}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                          {artifact.keywordHits.length} hits · {artifact.redactionCount} red
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-slate-50">
                          <td colSpan={5} className="p-4 space-y-3">
                            <div className="text-xs text-slate-700">{artifact.notes}</div>
                            {artifact.extractedTables.length > 0 && (
                              <div className="text-xs font-mono text-emerald-800">
                                Extracted SQLite/SQL tables:{' '}
                                {artifact.extractedTables
                                  .map((t) => `${t.tableName} (${t.columns.length} cols)`)
                                  .join(', ')}
                              </div>
                            )}
                            {artifact.keywordHits.length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[11px] font-medium text-slate-900">
                                  Redacted Lexicon Excerpts (first 10)
                                </div>
                                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-white">
                                  {artifact.keywordHits.slice(0, 10).map((hit, idx) => (
                                    <div
                                      key={`${hit.lineNumber}-${idx}`}
                                      className="px-3 py-1.5 font-mono text-[11px] flex gap-3"
                                    >
                                      <span className="text-slate-400 tabular-nums shrink-0">
                                        L{hit.lineNumber}
                                      </span>
                                      <span className="text-sky-800 shrink-0 font-medium">
                                        {hit.term}
                                      </span>
                                      <span className="text-slate-700 truncate">
                                        {hit.snippet}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
