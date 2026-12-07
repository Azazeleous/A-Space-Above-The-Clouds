import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Download,
  FileCode2,
  FileText,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  BookMetadata,
  ErdTable,
  PublicationChapter,
  ScannedArtifact,
  SerializedAiSession,
} from '../types/forensics';
import {
  buildEpub3Blob,
  buildSphinxBundleBlob,
  buildStandaloneHtmlBook,
  buildUnifiedMarkdownBook,
} from '../utils/epubSphinxBuilder';

interface PublisherViewProps {
  bookMeta: BookMetadata;
  chapters: PublicationChapter[];
  artifacts: ScannedArtifact[];
  erdTables: ErdTable[];
  serializedSessions: SerializedAiSession[];
  driveAccessToken: string | null;
  onUpdateBookMeta: (meta: BookMetadata) => void;
  onUpdateChapters: (chapters: PublicationChapter[]) => void;
  onSaveExportToDrive: (filename: string, mimeType: string, blob: Blob) => Promise<void>;
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'chapter'
  );
}

export const PublisherView: React.FC<PublisherViewProps> = ({
  bookMeta,
  chapters,
  artifacts,
  erdTables,
  serializedSessions,
  driveAccessToken,
  onUpdateBookMeta,
  onUpdateChapters,
  onSaveExportToDrive,
}) => {
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(
    chapters[0]?.id ?? null
  );
  const [aiTopic, setAiTopic] = useState('');
  const [isDrafting, setIsDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [driveSaveFormat, setDriveSaveFormat] = useState<'epub' | 'sphinx' | 'html' | 'md'>(
    'epub'
  );

  const selectedChapter =
    chapters.find((c) => c.id === selectedChapterId) ?? chapters[0] ?? null;

  const triggerDownload = (filename: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExport = async (
    format: 'epub' | 'sphinx' | 'html' | 'md' | 'json',
    saveToDrive = false
  ) => {
    setExportStatus(`Packaging ${format.toUpperCase()}...`);
    const baseSlug = slugify(bookMeta.title || 'nexus-documentation');

    try {
      let filename = '';
      let mimeType = '';
      let blob: Blob;

      if (format === 'epub') {
        filename = `${baseSlug}.epub`;
        mimeType = 'application/epub+zip';
        blob = await buildEpub3Blob(bookMeta, chapters);
      } else if (format === 'sphinx') {
        filename = `${baseSlug}-sphinx-rst.zip`;
        mimeType = 'application/zip';
        blob = await buildSphinxBundleBlob(bookMeta, chapters);
      } else if (format === 'html') {
        filename = `${baseSlug}.html`;
        mimeType = 'text/html';
        blob = new Blob([buildStandaloneHtmlBook(bookMeta, chapters)], {
          type: 'text/html;charset=utf-8',
        });
      } else if (format === 'md') {
        filename = `${baseSlug}.md`;
        mimeType = 'text/markdown';
        blob = new Blob([buildUnifiedMarkdownBook(bookMeta, chapters)], {
          type: 'text/markdown;charset=utf-8',
        });
      } else {
        filename = `${baseSlug}.json`;
        mimeType = 'application/json';
        blob = new Blob(
          [
            JSON.stringify(
              {
                exportedUtc: new Date().toISOString(),
                metadata: bookMeta,
                chapters,
              },
              null,
              2
            ),
          ],
          { type: 'application/json;charset=utf-8' }
        );
      }

      if (saveToDrive) {
        await onSaveExportToDrive(filename, mimeType, blob);
        setExportStatus(`Saved "${filename}" to Google Drive.`);
      } else {
        triggerDownload(filename, blob);
        setExportStatus(`Downloaded "${filename}".`);
      }
    } catch (err) {
      setExportStatus(
        err instanceof Error ? err.message : 'Export packaging failed.'
      );
    }
  };

  const handleAiDraftChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiTopic.trim() || isDrafting) return;
    setIsDrafting(true);
    setDraftError(null);

    try {
      const contextLines = [
        `IRDatabase tables (${erdTables.length}): ${erdTables.map((t) => `${t.name}[${t.evidenceClass}]`).join(', ')}`,
        `Audited artifacts (${artifacts.length}): ${artifacts
          .slice(0, 15)
          .map((a) => `${a.path}${a.isEnclave ? ' [ENCLAVE]' : ''}`)
          .join('; ')}`,
        `Serialized AI sessions (${serializedSessions.length}): ${serializedSessions
          .slice(0, 5)
          .map((s) => `${s.provider}: ${s.title}`)
          .join('; ')}`,
      ].join('\n');

      const res = await fetch('/api/gemini/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookTitle: bookMeta.title,
          topic: aiTopic.trim(),
          sourceContext: contextLines,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Chapter drafting failed.');

      const created: PublicationChapter = {
        id: `ch-${Date.now().toString(36)}`,
        title: aiTopic.trim(),
        slug: slugify(aiTopic.trim()),
        sourceTag: 'Gemini Sphinx/EPUB Draft',
        markdown: String(data.markdown || ''),
        attachedMediaIds: [],
      };
      onUpdateChapters([...chapters, created]);
      setSelectedChapterId(created.id);
      setAiTopic('');
    } catch (err) {
      setDraftError(
        err instanceof Error ? err.message : 'Unable to draft chapter.'
      );
    } finally {
      setIsDrafting(false);
    }
  };

  const handleAddWorkspaceSnapshots = () => {
    const generated: PublicationChapter[] = [];

    if (artifacts.length > 0) {
      const enclaveLines = artifacts
        .filter((a) => a.isEnclave)
        .map((a) => `- \`${a.path}\` — SHA-256 \`${a.sha256.slice(0, 16)}...\``);
      generated.push({
        id: `ch-drive-${Date.now().toString(36)}`,
        title: 'Audited Google Drive & Enclave Corpus',
        slug: 'audited-drive-enclave-corpus',
        sourceTag: `${artifacts.length} Audited Artifacts`,
        markdown: [
          `# Audited Drive & Enclave Inventory`,
          '',
          `Total artifacts verified read-only: ${artifacts.length}.`,
          '',
          '## Enclave & Vault Documents',
          ...(enclaveLines.length > 0
            ? enclaveLines
            : ['- No enclave-tagged documents discovered yet.']),
        ].join('\n'),
        attachedMediaIds: [],
      });
    }

    if (serializedSessions.length > 0) {
      generated.push({
        id: `ch-sessions-${Date.now().toString(36)}`,
        title: 'Serialized External AI Conversation Lineage',
        slug: 'serialized-ai-conversation-lineage',
        sourceTag: `${serializedSessions.length} Cataloged Sessions`,
        markdown: serializedSessions
          .map(
            (s) =>
              `## ${s.title} (${s.provider})\n\n- Captured UTC: ${s.capturedUtc}\n- SHA-256: \`${s.sha256}\`\n- Turns: ${s.turnCount} | Redactions: ${s.redactionCount}\n\n\`\`\`text\n${s.redactedTranscript.slice(0, 1400)}\n\`\`\``
          )
          .join('\n\n'),
        attachedMediaIds: [],
      });
    }

    if (generated.length > 0) {
      onUpdateChapters([...chapters, ...generated]);
      setSelectedChapterId(generated[0].id);
    }
  };

  const moveChapter = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= chapters.length) return;
    const copy = [...chapters];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    onUpdateChapters(copy);
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Nexus Sphinx & EPUB 3.0 Document Publisher
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-mono tabular-nums">{chapters.length} chapter(s)</span>
            <span aria-hidden="true">·</span>
            <span>Real EPUB 3.0 (.epub), Sphinx RST (.zip), HTML, Markdown, JSON & PDF</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleExport('epub')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Download EPUB 3.0</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('sphinx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>Sphinx RST (.zip)</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('html')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>HTML</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('md')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Markdown</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print PDF</span>
          </button>
        </div>
      </div>

      {/* Save Finished Product to Google Drive Bar */}
      <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div>
          <div className="font-semibold text-slate-900">
            Store Finished Publication in Google Drive (`Nexus Studio Outputs`)
          </div>
          <div className="text-slate-600 mt-0.5">
            {driveAccessToken
              ? 'Ready to upload finished EPUB, Sphinx RST ZIP, HTML, or Markdown directly into your dedicated Drive output folder.'
              : 'Sign in via Google Drive Audit to enable direct saving into your Google Drive output folder.'}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <select
            value={driveSaveFormat}
            onChange={(e) =>
              setDriveSaveFormat(e.target.value as 'epub' | 'sphinx' | 'html' | 'md')
            }
            className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white font-mono text-xs"
          >
            <option value="epub">EPUB 3.0 (.epub)</option>
            <option value="sphinx">Sphinx RST (.zip)</option>
            <option value="html">Standalone HTML</option>
            <option value="md">Unified Markdown</option>
          </select>
          <button
            type="button"
            disabled={!driveAccessToken}
            onClick={() => void handleExport(driveSaveFormat, true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>Save to Google Drive</span>
          </button>
        </div>
      </div>

      {exportStatus && (
        <div className="text-xs font-mono text-slate-700 bg-slate-100 border border-slate-200 rounded-md px-3.5 py-2">
          {exportStatus}
        </div>
      )}

      {/* Main Publisher Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 4 cols: Book Metadata + Chapter List + AI Chapter Generator */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3 text-xs">
            <h2 className="font-semibold text-slate-900">Publication Metadata</h2>
            <div className="space-y-2">
              <input
                type="text"
                value={bookMeta.title}
                onChange={(e) => onUpdateBookMeta({ ...bookMeta, title: e.target.value })}
                placeholder="Book Title"
                className="w-full px-3 py-1.5 border border-slate-200 rounded-md font-medium"
              />
              <input
                type="text"
                value={bookMeta.subtitle}
                onChange={(e) => onUpdateBookMeta({ ...bookMeta, subtitle: e.target.value })}
                placeholder="Subtitle"
                className="w-full px-3 py-1.5 border border-slate-200 rounded-md"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={bookMeta.author}
                  onChange={(e) => onUpdateBookMeta({ ...bookMeta, author: e.target.value })}
                  placeholder="Author"
                  className="px-3 py-1.5 border border-slate-200 rounded-md"
                />
                <input
                  type="text"
                  value={bookMeta.version}
                  onChange={(e) => onUpdateBookMeta({ ...bookMeta, version: e.target.value })}
                  placeholder="Version"
                  className="px-3 py-1.5 border border-slate-200 rounded-md font-mono"
                />
              </div>
            </div>
          </div>

          {/* Chapters TOC */}
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden text-xs">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Table of Contents ({chapters.length})
              </span>
              <div className="flex items-center gap-1.5">
                {(artifacts.length > 0 || serializedSessions.length > 0) && (
                  <button
                    type="button"
                    onClick={handleAddWorkspaceSnapshots}
                    className="px-2 py-1 text-[11px] bg-white border border-slate-200 text-slate-800 rounded-sm hover:bg-slate-100 cursor-pointer"
                  >
                    Sync Corpus
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const ch: PublicationChapter = {
                      id: `ch-${Date.now().toString(36)}`,
                      title: `Chapter ${chapters.length + 1}`,
                      slug: `chapter-${chapters.length + 1}`,
                      sourceTag: 'Manual Authoring',
                      markdown: '# New Chapter\n\nDocument architecture details and lineage references here.',
                      attachedMediaIds: [],
                    };
                    onUpdateChapters([...chapters, ch]);
                    setSelectedChapterId(ch.id);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-slate-900 text-white rounded-sm cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-200">
              {chapters.map((ch, idx) => (
                <div
                  key={ch.id}
                  onClick={() => setSelectedChapterId(ch.id)}
                  className={`px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer ${
                    selectedChapter?.id === ch.id ? 'bg-slate-100' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {idx + 1}. {ch.title}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 truncate">
                      {ch.sourceTag}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveChapter(idx, -1);
                      }}
                      className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
                      aria-label="Move chapter up"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveChapter(idx, 1);
                      }}
                      className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
                      aria-label="Move chapter down"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = chapters.filter((c) => c.id !== ch.id);
                        onUpdateChapters(next);
                        if (selectedChapterId === ch.id) {
                          setSelectedChapterId(next[0]?.id ?? null);
                        }
                      }}
                      className="p-1 text-slate-400 hover:text-rose-700 cursor-pointer"
                      aria-label="Delete chapter"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Gemini Chapter Drafter */}
          <form
            onSubmit={(e) => void handleAiDraftChapter(e)}
            className="bg-white border border-slate-200 rounded-md p-4 space-y-2.5 text-xs"
          >
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-slate-600" />
              <span>AI Sphinx / EPUB Chapter Drafter</span>
            </div>
            <input
              type="text"
              value={aiTopic}
              onChange={(e) => setAiTopic(e.target.value)}
              placeholder="e.g. Sovereign Link Recovery & IRDatabase Provenance"
              className="w-full px-3 py-1.5 border border-slate-200 rounded-md"
            />
            <button
              type="submit"
              disabled={isDrafting || !aiTopic.trim()}
              className="w-full py-2 font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
            >
              {isDrafting ? 'Drafting Chapter...' : 'Generate Grounded Chapter'}
            </button>
            {draftError && <div className="text-[11px] text-rose-700">{draftError}</div>}
          </form>
        </div>

        {/* Right 8 cols: Chapter Manuscript Editor */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-md overflow-hidden">
          {selectedChapter ? (
            <div className="divide-y divide-slate-200">
              <div className="p-4 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  value={selectedChapter.title}
                  onChange={(e) => {
                    const title = e.target.value;
                    onUpdateChapters(
                      chapters.map((c) =>
                        c.id === selectedChapter.id
                          ? { ...c, title, slug: slugify(title) }
                          : c
                      )
                    );
                  }}
                  className="flex-1 min-w-[240px] px-3 py-1.5 text-sm font-semibold bg-white border border-slate-200 rounded-md text-slate-900"
                />
                <span className="font-mono text-[11px] text-slate-500">
                  chapters/{selectedChapter.slug}.rst · {selectedChapter.sourceTag}
                </span>
              </div>

              <div className="p-4">
                <textarea
                  rows={22}
                  value={selectedChapter.markdown}
                  onChange={(e) =>
                    onUpdateChapters(
                      chapters.map((c) =>
                        c.id === selectedChapter.id
                          ? { ...c, markdown: e.target.value }
                          : c
                      )
                    )
                  }
                  className="w-full p-4 font-mono text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-slate-400"
                />
              </div>
            </div>
          ) : (
            <div className="p-10 text-center text-xs text-slate-500">
              Select or add a chapter to edit your Nexus EPUB / Sphinx manuscript.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
