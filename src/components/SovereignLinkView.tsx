import React from 'react';
import { Upload } from 'lucide-react';
import { SovereignLinkDetermination } from '../types/forensics';

interface SovereignLinkViewProps {
  matrix: SovereignLinkDetermination[];
  discoveredEndpoints: {
    label: string;
    artifacts: string[];
    transports: string[];
  }[];
  scannedCount: number;
  onOpenIntake: () => void;
}

function getEvidenceColor(cls: SovereignLinkDetermination['evidenceClass']): string {
  switch (cls) {
    case 'VERIFIED':
      return 'text-emerald-700';
    case 'OBSERVED':
      return 'text-sky-800';
    case 'REPORTED':
      return 'text-amber-700';
    case 'INFERRED':
      return 'text-indigo-700';
    case 'PROPOSED':
      return 'text-slate-600';
    case 'MISSING':
    default:
      return 'text-rose-700';
  }
}

export const SovereignLinkView: React.FC<SovereignLinkViewProps> = ({
  matrix,
  discoveredEndpoints,
  scannedCount,
  onOpenIntake,
}) => {
  const verifiedOrObserved = matrix.filter(
    (m) => m.evidenceClass === 'VERIFIED' || m.evidenceClass === 'OBSERVED'
  ).length;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="max-w-3xl">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Output A. Sovereign Link Endpoint Map & 12-Point Matrix
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {verifiedOrObserved}/12 determinations backed by artifact evidence
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {scannedCount} historical file(s) scanned read-only
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenIntake}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Load Historical Artifacts</span>
        </button>
      </div>

      {/* Candidate Endpoint & Transport Map */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Endpoint & Transport Evidence Map
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Machines, environments, and cloud remotes named in the brief are listed below strictly by observed artifact evidence. None are assumed active without script, log, or Git verification.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="py-2.5 px-4 font-medium">Candidate Endpoint</th>
                <th className="py-2.5 px-4 font-medium">Evidence Status</th>
                <th className="py-2.5 px-4 font-medium">Co-occurring Transports</th>
                <th className="py-2.5 px-4 font-medium text-right">Matched Artifacts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {discoveredEndpoints.map((ep) => {
                const hasEvidence = ep.artifacts.length > 0;
                return (
                  <tr key={ep.label} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                      {ep.label}
                    </td>
                    <td className="py-2.5 px-4 font-mono">
                      <span className={hasEvidence ? 'text-sky-800 font-medium' : 'text-rose-700'}>
                        {hasEvidence ? 'OBSERVED' : 'MISSING EVIDENCE'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">
                      {ep.transports.length > 0 ? ep.transports.join(', ') : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700">
                      {hasEvidence ? (
                        <span title={ep.artifacts.join('\n')}>
                          {ep.artifacts.length} file(s)
                        </span>
                      ) : (
                        '0'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 12-Point Determination Table */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            12-Point Forensic Determination Matrix
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Distinguishes executable/log/Git proof from documentation claims or unverified gaps.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="py-2.5 px-4 font-medium w-12 text-right">#</th>
                <th className="py-2.5 px-4 font-medium w-64">Forensic Question</th>
                <th className="py-2.5 px-4 font-medium w-32">Classification</th>
                <th className="py-2.5 px-4 font-medium w-32">Reality State</th>
                <th className="py-2.5 px-4 font-medium">Finding & Citations</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {matrix.map((row) => (
                <tr key={row.index} className="align-top hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-500">
                    {String(row.index).padStart(2, '0')}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900">
                    {row.question}
                  </td>
                  <td className={`py-3 px-4 font-mono font-medium ${getEvidenceColor(row.evidenceClass)}`}>
                    {row.evidenceClass}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-700">
                    {row.implementationState}
                  </td>
                  <td className="py-3 px-4 text-slate-600 leading-relaxed">
                    <div>{row.finding}</div>
                    {row.citations.length > 0 && (
                      <div className="mt-1.5 font-mono text-[11px] text-slate-500">
                        Citations: {row.citations.join(' · ')}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
