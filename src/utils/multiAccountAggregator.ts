import { LinkedGoogleAccount } from './googleAuth';
import { GaiaMemoryRecord } from './gaiaFirestore';
import {
  GaiaSeriesAccountRecord,
  GeminiThreadRecord,
} from './singularityFirestore';
import {
  listWorkspaceDriveFiles,
  WorkspaceDriveItem,
} from './workspaceClient';

export interface UnifiedAccountDriveItem extends WorkspaceDriveItem {
  accountEmail: string;
  accountDisplayName: string;
}

export interface MultiAccountAggregationResult {
  items: UnifiedAccountDriveItem[];
  perAccountDigests: Array<{
    email: string;
    displayName: string;
    photoURL?: string;
    fileCount: number;
    digest: string;
    error?: string;
  }>;
  queriedAccounts: number;
}

export async function aggregateMultiAccountDrives(
  linkedAccounts: LinkedGoogleAccount[],
  options?: { query?: string; pageSizePerAccount?: number; allowedEmails?: Set<string> }
): Promise<MultiAccountAggregationResult> {
  const activeList = linkedAccounts.filter((acc) => {
    if (!acc.accessToken) return false;
    if (options?.allowedEmails && options.allowedEmails.size > 0) {
      return options.allowedEmails.has(acc.email.toLowerCase());
    }
    return true;
  });

  if (activeList.length === 0) {
    return { items: [], perAccountDigests: [], queriedAccounts: 0 };
  }

  const pageSize = Math.max(5, Math.min(35, options?.pageSizePerAccount ?? 20));

  const results = await Promise.all(
    activeList.map(async (acc) => {
      try {
        const files = await listWorkspaceDriveFiles(acc.accessToken, {
          scope: 'my_drive',
          query: options?.query,
          pageSize,
        });
        const tagged: UnifiedAccountDriveItem[] = files.map((f) => ({
          ...f,
          accountEmail: acc.email,
          accountDisplayName: acc.displayName,
        }));
        const digestLines = files
          .slice(0, 18)
          .map((f) => {
            const typeTag = f.mimeType.includes('folder')
              ? 'folder'
              : f.mimeType.includes('document')
                ? 'doc'
                : f.mimeType.includes('spreadsheet')
                  ? 'sheet'
                  : f.mimeType.includes('presentation')
                    ? 'slides'
                    : 'file';
            return `- [${typeTag}] ${f.name}`;
          })
          .join('\n');
        return {
          tagged,
          digest: {
            email: acc.email,
            displayName: acc.displayName,
            photoURL: acc.photoURL || undefined,
            fileCount: files.length,
            digest:
              digestLines ||
              `Account ${acc.email} connected with 0 files matching query.`,
          },
        };
      } catch (err) {
        return {
          tagged: [] as UnifiedAccountDriveItem[],
          digest: {
            email: acc.email,
            displayName: acc.displayName,
            photoURL: acc.photoURL || undefined,
            fileCount: 0,
            digest: '',
            error:
              err instanceof Error
                ? err.message === 'AUTH_EXPIRED'
                  ? 'Session expired — reconnect account'
                  : err.message
                : 'Unable to list Drive files',
          },
        };
      }
    })
  );

  const mergedItems = results
    .flatMap((r) => r.tagged)
    .sort((a, b) => (b.modifiedTime || '').localeCompare(a.modifiedTime || ''));

  return {
    items: mergedItems,
    perAccountDigests: results.map((r) => r.digest),
    queriedAccounts: activeList.length,
  };
}

export function buildSingularityContextPacket(params: {
  workspaceSummary: string;
  seriesAccounts: GaiaSeriesAccountRecord[];
  liveDriveItems: UnifiedAccountDriveItem[];
  memories: GaiaMemoryRecord[];
  recentThreads: GeminiThreadRecord[];
  enabledConnections: {
    multiDrive: boolean;
    gemgemMemory: boolean;
    threadEngrams: boolean;
    workspaceState: boolean;
  };
}): string {
  const parts: string[] = [];

  if (params.enabledConnections.workspaceState && params.workspaceSummary) {
    parts.push(`## Active Studio State\n${params.workspaceSummary}`);
  }

  if (params.enabledConnections.multiDrive) {
    const activeSeries = params.seriesAccounts.filter((a) => a.includeInSingularity);
    if (activeSeries.length > 0) {
      const accountBlocks = activeSeries.map((acc) => {
        const digestPreview = acc.driveDigest
          ? `\n${acc.driveDigest.slice(0, 1200)}`
          : '\n(No Drive digest indexed yet)';
        return `### Account: ${acc.displayName} <${acc.email}> [${acc.seriesRole}, ${acc.indexedFileCount} indexed]${digestPreview}`;
      });
      parts.push(
        `## Unified Multi-Account Gaia Series Drive Network (${activeSeries.length} accounts)\n${accountBlocks.join('\n')}`
      );
    }

    if (params.liveDriveItems.length > 0) {
      const topFiles = params.liveDriveItems
        .slice(0, 24)
        .map(
          (f) =>
            `- ${f.name} (${f.accountEmail}${f.modifiedTime ? `, updated ${f.modifiedTime.slice(0, 10)}` : ''})`
        )
        .join('\n');
      parts.push(`## Live Cross-Account Drive Index\n${topFiles}`);
    }
  }

  if (params.enabledConnections.gemgemMemory && params.memories.length > 0) {
    const memLines = params.memories
      .slice(0, 12)
      .map(
        (m) =>
          `- **${m.title}** (${m.sourcePath}): ${m.summary.slice(0, 320)}`
      )
      .join('\n');
    parts.push(`## Persistent GemGem Memory Engrams (${params.memories.length} total)\n${memLines}`);
  }

  if (params.enabledConnections.threadEngrams && params.recentThreads.length > 0) {
    const engrams = params.recentThreads
      .filter((t) => t.engramSummary)
      .slice(0, 8)
      .map((t) => `- [${t.title}]: ${t.engramSummary?.slice(0, 260)}`)
      .join('\n');
    if (engrams) {
      parts.push(`## Prior Gemini Conversation Engrams\n${engrams}`);
    }
  }

  return parts.join('\n\n').slice(0, 15500);
}
