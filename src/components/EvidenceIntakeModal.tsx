import React, { useRef, useState } from 'react';
import { FolderOpen, FileText, ShieldCheck, X } from 'lucide-react';

interface EvidenceIntakeModalProps {
  isOpen: boolean;
  isScanning: boolean;
  onClose: () => void;
  onFilesSelected: (files: File[]) => void;
}

export const EvidenceIntakeModal: React.FC<EvidenceIntakeModalProps> = ({
  isOpen,
  isScanning,
  onClose,
  onFilesSelected,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dirInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  if (!isOpen) return null;

  const handleFileList = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    onFilesSelected(Array.from(list));
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    handleFileList(e.dataTransfer.files);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="intake-modal-title"
    >
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 id="intake-modal-title" className="text-base font-semibold text-slate-900">
              Read-Only Forensic Evidence Intake
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Files are hashed and parsed strictly in-browser; zero files are modified, executed, or uploaded.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-md p-7 text-center transition-colors ${
              dragActive
                ? 'border-slate-900 bg-slate-50'
                : 'border-slate-300 bg-slate-50/50'
            }`}
          >
            <p className="text-sm font-medium text-slate-900">
              Drop historical Nexus / GAIA files here
            </p>
            <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto leading-relaxed">
              Accepts <span className="font-mono">.sqlite</span>, <span className="font-mono">.sqlite3</span>, <span className="font-mono">.db</span>, <span className="font-mono">.sql</span>, <span className="font-mono">.sh</span>, <span className="font-mono">.md</span>, <span className="font-mono">.jsonl</span>, <span className="font-mono">.json</span>, <span className="font-mono">.yaml</span>, <span className="font-mono">.meta</span>, source trees, and <span className="font-mono">.git/</span> logs.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={isScanning}
                onClick={() => dirInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{isScanning ? 'Hashing & Scanning...' : 'Select Directory'}</span>
              </button>

              <button
                type="button"
                disabled={isScanning}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Select Individual Files</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                handleFileList(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={dirInputRef}
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              onChange={(e) => {
                handleFileList(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 flex items-start gap-3 text-xs text-slate-600 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <span className="font-medium text-slate-900">Automated Secret & PII Redaction: </span>
              Passwords, API keys, OAuth tokens, private keys, cookies, SSNs, and operator email addresses are stripped before excerpts or SQLite table columns appear in the UI or exported reports.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
