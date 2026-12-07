import React from 'react';
import { Upload } from 'lucide-react';
import { MissingEvidenceItem } from '../types/forensics';

interface MissingEvidenceViewProps {
  items: MissingEvidenceItem[];
  onOpenIntake: () => void;
}

export const MissingEvidenceView: React.FC<MissingEvidenceViewProps> = ({
  items,
  onOpenIntake,
}) => {
  const missingCount = items.filter((i) => i.status === 'MISSING').length;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="max-w-3xl">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Output C. Missing-Evidence Report
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-mono tabular-nums text-rose-700 font-medium">
              {missingCount} of {items.length} requested target groups currently missing
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Initial workspace audit confirmed only the Vite/React starter files exist; no Nexus/GAIA historical files were attached.
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenIntake}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Supply Evidence Files</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="py-2.5 px-4 font-medium">Requested Target Artifact / Path</th>
              <th className="py-2.5 px-4 font-medium w-44">Category</th>
              <th className="py-2.5 px-4 font-medium w-28">Status</th>
              <th className="py-2.5 px-4 font-medium">Verification Requirement / Matched Path</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {items.map((item) => (
              <tr key={item.id} className="align-top hover:bg-slate-50/70">
                <td className="py-3 px-4 font-mono font-medium text-slate-900">
                  {item.target}
                </td>
                <td className="py-3 px-4 text-slate-600">{item.category}</td>
                <td className="py-3 px-4 font-mono font-medium">
                  <span
                    className={
                      item.status === 'VERIFIED'
                        ? 'text-emerald-700'
                        : item.status === 'OBSERVED'
                          ? 'text-sky-800'
                          : 'text-rose-700'
                    }
                  >
                    {item.status}
                  </span>
                </td>
                <td className="py-3 px-4 text-slate-600 leading-relaxed">
                  <div>{item.requiredToVerify}</div>
                  {item.matchedPath && (
                    <div className="mt-1.5 font-mono text-[11px] text-slate-700">
                      Matched: {item.matchedPath}
                      {item.sha256 ? ` · SHA-256 ${item.sha256.slice(0, 16)}...` : ''}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Explicit Forensic Rule Statement */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-2 text-xs text-slate-600 leading-relaxed">
        <h2 className="text-sm font-semibold text-slate-900">
          Forensic Integrity Guarantee
        </h2>
        <p>
          Per the forensic verification mandate, no historical commits, scripts, timestamps, endpoint transfers, or database records have been fabricated. All IRDatabase tables remain classified as <span className="font-mono text-slate-900">PROPOSED</span> until actual <span className="font-mono text-slate-900">.db</span>, <span className="font-mono text-slate-900">.sqlite</span>, <span className="font-mono text-slate-900">.sqlite3</span>, or <span className="font-mono text-slate-900">.sql</span> files are loaded via the read-only client-side scanner.
        </p>
      </div>
    </div>
  );
};
