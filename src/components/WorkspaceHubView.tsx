import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ClipboardList,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Loader2,
  Mail,
  MessageSquare,
  Pin,
  Plus,
  Presentation,
  RefreshCw,
  Search,
  Send,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { LinkedGoogleAccount } from '../utils/googleAuth';
import { aggregateMultiAccountDrives } from '../utils/multiAccountAggregator';
import {
  appendGoogleSheetRow,
  createCalendarEvent,
  createGmailDraft,
  createGoogleMeetSpace,
  createGoogleTask,
  fetchGoogleDocDetail,
  fetchGoogleFormDetail,
  fetchGoogleSheetDetail,
  fetchGoogleSlideDetail,
  listCalendarEvents,
  listGmailMessages,
  listGoogleChatMessages,
  listGoogleChatSpaces,
  listGoogleContacts,
  listGoogleTasks,
  listWorkspaceDriveFiles,
  readDriveTextContent,
  WorkspaceCalendarEvent,
  WorkspaceChatMessage,
  WorkspaceChatSpace,
  WorkspaceContact,
  WorkspaceDocDetail,
  WorkspaceDriveItem,
  WorkspaceFormDetail,
  WorkspaceGmailMessage,
  WorkspaceMeetSpace,
  WorkspaceSheetDetail,
  WorkspaceSlideDetail,
  WorkspaceTaskItem,
  WorkspaceTaskList,
} from '../utils/workspaceClient';

type WorkspaceService =
  | 'drive'
  | 'docs'
  | 'sheets'
  | 'slides'
  | 'gmail'
  | 'calendar'
  | 'tasks'
  | 'people'
  | 'forms'
  | 'meet'
  | 'chat';

interface PendingConfirmation {
  title: string;
  description: string;
  details: Array<{ label: string; value: string }>;
  confirmLabel: string;
  execute: () => Promise<void>;
}

interface WorkspaceHubViewProps {
  accessToken: string | null;
  linkedAccounts: LinkedGoogleAccount[];
  activeAccountEmail: string | null;
  onAddGoogleAccount: () => Promise<void>;
  onSwitchAccount: (email: string) => void;
  onRemoveAccount: (email: string) => void;
  onReconnectAccount: () => Promise<void>;
  onSendFileToEnclave: (file: { name: string; content: string; driveFileId?: string }) => void;
  onOpenLabWithCode: (file: { name: string; content: string }) => void;
}

const SERVICE_TABS: Array<{
  id: WorkspaceService;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'drive', label: 'Drive', icon: HardDrive },
  { id: 'docs', label: 'Docs', icon: FileText },
  { id: 'sheets', label: 'Sheets', icon: FileSpreadsheet },
  { id: 'slides', label: 'Slides', icon: Presentation },
  { id: 'gmail', label: 'Gmail', icon: Mail },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'people', label: 'People', icon: Users },
  { id: 'forms', label: 'Forms', icon: ClipboardList },
  { id: 'meet', label: 'Meet', icon: Video },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
];

function formatBytes(size?: string): string {
  if (!size) return '—';
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const WorkspaceHubView: React.FC<WorkspaceHubViewProps> = ({
  accessToken,
  linkedAccounts,
  activeAccountEmail,
  onAddGoogleAccount,
  onSwitchAccount,
  onRemoveAccount,
  onReconnectAccount,
  onSendFileToEnclave,
  onOpenLabWithCode,
}) => {
  const [service, setService] = useState<WorkspaceService>('drive');
  const [driveScope, setDriveScope] = useState<
    'my_drive' | 'shared_with_me' | 'shared_drives' | 'all_accounts'
  >('my_drive');
  const [pinnedFolderId, setPinnedFolderId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Per-service state
  const [driveFiles, setDriveFiles] = useState<
    Array<WorkspaceDriveItem & { accountEmail?: string }>
  >([]);
  const [selectedDriveFile, setSelectedDriveFile] = useState<
    (WorkspaceDriveItem & { accountEmail?: string }) | null
  >(null);
  const [driveFileText, setDriveFileText] = useState<string>('');
  const [readingFile, setReadingFile] = useState(false);

  const [docDetail, setDocDetail] = useState<WorkspaceDocDetail | null>(null);
  const [sheetDetail, setSheetDetail] = useState<WorkspaceSheetDetail | null>(null);
  const [appendRowText, setAppendRowText] = useState('');
  const [slideDetail, setSlideDetail] = useState<WorkspaceSlideDetail | null>(null);
  const [formDetail, setFormDetail] = useState<WorkspaceFormDetail | null>(null);

  const [gmailMessages, setGmailMessages] = useState<WorkspaceGmailMessage[]>([]);
  const [draftTo, setDraftTo] = useState('');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');

  const [calendarEvents, setCalendarEvents] = useState<WorkspaceCalendarEvent[]>([]);
  const [eventSummary, setEventSummary] = useState('');
  const [eventStart, setEventStart] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return d.toISOString().slice(0, 16);
  });
  const [eventDurationMin, setEventDurationMin] = useState(45);
  const [eventDescription, setEventDescription] = useState('');

  const [taskLists, setTaskLists] = useState<WorkspaceTaskList[]>([]);
  const [activeTaskListId, setActiveTaskListId] = useState('@default');
  const [tasks, setTasks] = useState<WorkspaceTaskItem[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskNotes, setNewTaskNotes] = useState('');

  const [contacts, setContacts] = useState<WorkspaceContact[]>([]);
  const [createdMeetSpaces, setCreatedMeetSpaces] = useState<WorkspaceMeetSpace[]>([]);

  const [chatSpaces, setChatSpaces] = useState<WorkspaceChatSpace[]>([]);
  const [selectedChatSpace, setSelectedChatSpace] = useState<WorkspaceChatSpace | null>(null);
  const [chatMessages, setChatMessages] = useState<WorkspaceChatMessage[]>([]);

  // Mandatory explicit confirmation modal for any Workspace write/create/draft/append action
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const activeAccount =
    linkedAccounts.find((a) => a.email.toLowerCase() === activeAccountEmail?.toLowerCase()) ||
    linkedAccounts[0] ||
    null;

  const loadActiveService = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    setStatusNotice(null);

    try {
      if (service === 'drive') {
        if (driveScope === 'all_accounts' && linkedAccounts.length > 0) {
          const agg = await aggregateMultiAccountDrives(linkedAccounts, {
            query: searchQuery,
            pageSizePerAccount: 20,
          });
          setDriveFiles(agg.items);
          setStatusNotice(
            `Aggregated ${agg.items.length} Drive files across ${agg.queriedAccounts} Gaia Series account(s).`
          );
        } else {
          const files = await listWorkspaceDriveFiles(accessToken, {
            scope: driveScope === 'all_accounts' ? 'my_drive' : driveScope,
            query: searchQuery,
            folderId: driveScope === 'my_drive' && pinnedFolderId ? pinnedFolderId : undefined,
          });
          setDriveFiles(files);
        }
      } else if (service === 'docs') {
        const files = await listWorkspaceDriveFiles(accessToken, {
          scope: 'docs',
          query: searchQuery,
        });
        setDriveFiles(files);
        setDocDetail(null);
      } else if (service === 'sheets') {
        const files = await listWorkspaceDriveFiles(accessToken, {
          scope: 'sheets',
          query: searchQuery,
        });
        setDriveFiles(files);
        setSheetDetail(null);
      } else if (service === 'slides') {
        const files = await listWorkspaceDriveFiles(accessToken, {
          scope: 'slides',
          query: searchQuery,
        });
        setDriveFiles(files);
        setSlideDetail(null);
      } else if (service === 'forms') {
        const files = await listWorkspaceDriveFiles(accessToken, {
          scope: 'forms',
          query: searchQuery,
        });
        setDriveFiles(files);
        setFormDetail(null);
      } else if (service === 'gmail') {
        const msgs = await listGmailMessages(accessToken, searchQuery);
        setGmailMessages(msgs);
      } else if (service === 'calendar') {
        const evs = await listCalendarEvents(accessToken);
        setCalendarEvents(evs);
      } else if (service === 'tasks') {
        const res = await listGoogleTasks(accessToken);
        setTaskLists(res.lists);
        setActiveTaskListId(res.activeListId);
        setTasks(res.tasks);
      } else if (service === 'people') {
        const list = await listGoogleContacts(accessToken);
        setContacts(list);
      } else if (service === 'chat') {
        const spaces = await listGoogleChatSpaces(accessToken);
        setChatSpaces(spaces);
        setSelectedChatSpace(null);
        setChatMessages([]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch Google Workspace data.';
      if (msg === 'AUTH_EXPIRED') {
        setError('Your Google Workspace session expired. Click Reconnect Account above to refresh access.');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [accessToken, driveScope, linkedAccounts, pinnedFolderId, searchQuery, service]);

  useEffect(() => {
    if (accessToken && service !== 'meet') {
      void loadActiveService();
    }
  }, [accessToken, service, driveScope, pinnedFolderId, loadActiveService]);

  const handleInspectDriveFile = async (
    file: WorkspaceDriveItem & { accountEmail?: string }
  ) => {
    const fileToken =
      (file.accountEmail
        ? linkedAccounts.find(
            (a) => a.email.toLowerCase() === file.accountEmail?.toLowerCase()
          )?.accessToken
        : null) || accessToken;
    if (!fileToken) return;
    setSelectedDriveFile(file);
    setError(null);
    setReadingFile(true);
    try {
      if (service === 'docs') {
        const detail = await fetchGoogleDocDetail(fileToken, file.id);
        setDocDetail(detail);
      } else if (service === 'sheets') {
        const detail = await fetchGoogleSheetDetail(fileToken, file.id);
        setSheetDetail(detail);
      } else if (service === 'slides') {
        const detail = await fetchGoogleSlideDetail(fileToken, file.id);
        setSlideDetail(detail);
      } else if (service === 'forms') {
        const detail = await fetchGoogleFormDetail(fileToken, file.id);
        setFormDetail(detail);
      } else {
        const text = await readDriveTextContent(fileToken, file.id, file.mimeType);
        setDriveFileText(text);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect selected item.');
    } finally {
      setReadingFile(false);
    }
  };

  const handleSelectChatSpace = async (space: WorkspaceChatSpace) => {
    if (!accessToken) return;
    setSelectedChatSpace(space);
    setReadingFile(true);
    setError(null);
    try {
      const msgs = await listGoogleChatMessages(accessToken, space.name);
      setChatMessages(msgs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read Google Chat messages.');
    } finally {
      setReadingFile(false);
    }
  };

  const runConfirmedAction = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    setError(null);
    try {
      await pendingConfirm.execute();
      setPendingConfirm(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace action failed.');
      setPendingConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const requestAppendSheetRow = () => {
    if (!accessToken || !sheetDetail || !appendRowText.trim()) return;
    const cells = appendRowText.split(',').map((c) => c.trim());
    const targetSheet = sheetDetail.sheetNames[0] || 'Sheet1';
    setPendingConfirm({
      title: 'Confirm Google Sheets Row Append',
      description: 'This will append one new row to your live Google Spreadsheet.',
      details: [
        { label: 'Google Account', value: activeAccount?.email || 'Active account' },
        { label: 'Spreadsheet', value: sheetDetail.title },
        { label: 'Tab', value: targetSheet },
        { label: 'Row Values', value: cells.join(' | ') },
      ],
      confirmLabel: 'Append Row',
      execute: async () => {
        await appendGoogleSheetRow(accessToken, sheetDetail.spreadsheetId, targetSheet, cells);
        setAppendRowText('');
        const updated = await fetchGoogleSheetDetail(accessToken, sheetDetail.spreadsheetId);
        setSheetDetail(updated);
        setStatusNotice(`Appended row to "${sheetDetail.title}" (${targetSheet}).`);
      },
    });
  };

  const requestCreateGmailDraft = () => {
    if (!accessToken || !draftTo.trim() || !draftSubject.trim()) return;
    setPendingConfirm({
      title: 'Confirm Gmail Draft Creation',
      description: 'This creates a saved draft in Gmail (it does not send the email).',
      details: [
        { label: 'Google Account', value: activeAccount?.email || 'Active account' },
        { label: 'Recipient', value: draftTo.trim() },
        { label: 'Subject', value: draftSubject.trim() },
        { label: 'Preview', value: draftBody.trim().slice(0, 120) || '(Empty body)' },
      ],
      confirmLabel: 'Create Draft',
      execute: async () => {
        const draft = await createGmailDraft(
          accessToken,
          draftTo.trim(),
          draftSubject.trim(),
          draftBody.trim()
        );
        setDraftTo('');
        setDraftSubject('');
        setDraftBody('');
        setStatusNotice(`Created Gmail draft (ID: ${draft.id}).`);
      },
    });
  };

  const requestCreateCalendarEvent = () => {
    if (!accessToken || !eventSummary.trim() || !eventStart) return;
    const startDate = new Date(eventStart);
    const endDate = new Date(startDate.getTime() + Math.max(15, eventDurationMin) * 60 * 1000);
    setPendingConfirm({
      title: 'Confirm Google Calendar Event',
      description: 'This will add an event to your primary Google Calendar.',
      details: [
        { label: 'Google Account', value: activeAccount?.email || 'Active account' },
        { label: 'Title', value: eventSummary.trim() },
        { label: 'Starts', value: startDate.toLocaleString() },
        { label: 'Duration', value: `${eventDurationMin} minutes` },
      ],
      confirmLabel: 'Create Event',
      execute: async () => {
        await createCalendarEvent(accessToken, {
          summary: eventSummary.trim(),
          description: eventDescription.trim(),
          startIso: startDate.toISOString(),
          endIso: endDate.toISOString(),
        });
        setEventSummary('');
        setEventDescription('');
        const evs = await listCalendarEvents(accessToken);
        setCalendarEvents(evs);
        setStatusNotice(`Scheduled calendar event "${eventSummary.trim()}".`);
      },
    });
  };

  const requestCreateTask = () => {
    if (!accessToken || !newTaskTitle.trim()) return;
    setPendingConfirm({
      title: 'Confirm Google Task Creation',
      description: 'This will create a new task inside your active Google Tasks list.',
      details: [
        { label: 'Google Account', value: activeAccount?.email || 'Active account' },
        {
          label: 'Task List',
          value: taskLists.find((l) => l.id === activeTaskListId)?.title || 'Default List',
        },
        { label: 'Task Title', value: newTaskTitle.trim() },
      ],
      confirmLabel: 'Add Task',
      execute: async () => {
        await createGoogleTask(accessToken, activeTaskListId, newTaskTitle.trim(), newTaskNotes.trim());
        setNewTaskTitle('');
        setNewTaskNotes('');
        const res = await listGoogleTasks(accessToken);
        setTasks(res.tasks);
        setStatusNotice(`Created task "${newTaskTitle.trim()}".`);
      },
    });
  };

  const requestCreateMeetSpace = () => {
    if (!accessToken) return;
    setPendingConfirm({
      title: 'Confirm Google Meet Space Creation',
      description: 'This provisions a live Google Meet room link under your active Google account.',
      details: [
        { label: 'Google Account', value: activeAccount?.email || 'Active account' },
        { label: 'Action', value: 'POST https://meet.googleapis.com/v2/spaces' },
      ],
      confirmLabel: 'Create Meet Space',
      execute: async () => {
        const space = await createGoogleMeetSpace(accessToken);
        setCreatedMeetSpaces((prev) => [space, ...prev]);
        setStatusNotice(`Created Google Meet space (${space.meetingCode || space.name}).`);
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* Header + Multi-Account Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Google Workspace Suite & Multi-Account Shared Project Hub
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Switch between multiple Google accounts in-memory, inspect Drive, Docs, Sheets, Slides, Gmail, Calendar, Tasks, People, Forms, Meet, and Chat, or send Drive files straight into the Cloud Enclave.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void onAddGoogleAccount()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add Google Account
            </button>
            <button
              onClick={() => void loadActiveService()}
              disabled={!accessToken || loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Linked Accounts Strip */}
        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
            Linked Accounts:
          </span>
          {linkedAccounts.length === 0 ? (
            <button
              onClick={() => void onReconnectAccount()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-50 border border-amber-200 text-amber-800 rounded-lg hover:bg-amber-100"
            >
              Connect Google Workspace Account
            </button>
          ) : (
            linkedAccounts.map((acc) => {
              const isActive = acc.email.toLowerCase() === activeAccount?.email.toLowerCase();
              return (
                <div
                  key={acc.email}
                  className={`inline-flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-lg border text-xs ${
                    isActive
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-900 font-semibold'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <button
                    onClick={() => onSwitchAccount(acc.email)}
                    className="inline-flex items-center gap-1.5"
                    title={`Switch active Workspace token to ${acc.email}`}
                  >
                    {acc.photoURL ? (
                      <img src={acc.photoURL} alt="" className="w-4 h-4 rounded-full" />
                    ) : (
                      <span className="w-4 h-4 rounded-full bg-indigo-600 text-white text-[10px] flex items-center justify-center">
                        {acc.displayName[0]?.toUpperCase() || 'G'}
                      </span>
                    )}
                    <span className="font-mono text-[11px]">{acc.email}</span>
                  </button>
                  {linkedAccounts.length > 1 && (
                    <button
                      onClick={() => onRemoveAccount(acc.email)}
                      className="p-0.5 text-slate-400 hover:text-rose-600"
                      title="Remove account from session"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Service Navigation Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap gap-1">
        {SERVICE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = service === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => {
                setService(tab.id);
                setSelectedDriveFile(null);
                setDriveFileText('');
                setError(null);
                setStatusNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Alerts */}
      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => void onReconnectAccount()}
            className="px-2.5 py-1 bg-rose-600 text-white font-semibold rounded-md hover:bg-rose-700 shrink-0"
          >
            Reconnect
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center gap-2 text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{statusNotice}</span>
        </div>
      )}

      {!accessToken ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <HardDrive className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-slate-900">
            Connect Google Workspace to Access Your Live Suite
          </h3>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Your Workspace access tokens stay strictly in browser memory and never persist to local storage. Click below to sign in or reconnect.
          </p>
          <button
            onClick={() => void onReconnectAccount()}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg"
          >
            Authorize Google Workspace
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          {/* Search & Drive Scope Bar */}
          {(['drive', 'docs', 'sheets', 'slides', 'forms', 'gmail'] as WorkspaceService[]).includes(
            service
          ) && (
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-md">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void loadActiveService();
                    }}
                    placeholder={`Filter ${service} items...`}
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <button
                  onClick={() => void loadActiveService()}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                >
                  Search
                </button>
              </div>

              {service === 'drive' && (
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      ['my_drive', 'My Drive'],
                      ['shared_with_me', 'Shared with me'],
                      ['shared_drives', 'Shared Drives'],
                      ['all_accounts', `All Series Accounts (${linkedAccounts.length})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setDriveScope(id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border ${
                        driveScope === id
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  {pinnedFolderId && (
                    <button
                      onClick={() => setPinnedFolderId('')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono bg-amber-50 border border-amber-200 text-amber-800 rounded-md"
                    >
                      <Pin className="w-3 h-3" />
                      Folder: {pinnedFolderId.slice(0, 10)}…
                      <X className="w-3 h-3 ml-0.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* DRIVE / DOCS / SHEETS / SLIDES / FORMS SPLIT VIEW */}
          {(['drive', 'docs', 'sheets', 'slides', 'forms'] as WorkspaceService[]).includes(
            service
          ) && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                  <span>{service} Inventory</span>
                  <span className="font-mono tabular-nums">{driveFiles.length} items</span>
                </div>
                <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
                  {loading ? (
                    <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading {service}...
                    </div>
                  ) : driveFiles.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No matching {service} files found in this account.
                    </div>
                  ) : (
                    driveFiles.map((file) => {
                      const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
                      const isSelected = selectedDriveFile?.id === file.id;
                      return (
                        <div
                          key={file.id}
                          className={`px-3 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors ${
                            isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <button
                            onClick={() => {
                              if (isFolder && service === 'drive') {
                                setPinnedFolderId(file.id);
                                setDriveScope('my_drive');
                              } else {
                                void handleInspectDriveFile(file);
                              }
                            }}
                            className="flex-1 text-left min-w-0"
                          >
                            <div className="flex items-center gap-2">
                              {isFolder ? (
                                <FolderOpen className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              ) : (
                                <FileText className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                              )}
                              <span className="font-medium text-slate-900 truncate">
                                {file.name}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-3 text-[11px] text-slate-500 font-mono tabular-nums">
                              <span>{formatDateShort(file.modifiedTime)}</span>
                              <span>{formatBytes(file.size)}</span>
                              {file.shared && <span className="text-indigo-600">Shared</span>}
                            </div>
                          </button>
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1 text-slate-400 hover:text-indigo-600"
                              title="Open in Google"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Detail Inspector Pane */}
              <div className="lg:col-span-7 border border-slate-200 rounded-lg p-4 min-h-[380px] flex flex-col">
                {readingFile ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-500 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Fetching live Workspace content...
                  </div>
                ) : !selectedDriveFile ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-500 px-6">
                    <FileText className="w-7 h-7 text-slate-300 mb-2" />
                    Select a file on the left to inspect its structured content, append rows, or mount it directly into the Cloud Enclave terminal.
                  </div>
                ) : service === 'docs' && docDetail ? (
                  <div className="space-y-3 flex-1 flex flex-col">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{docDetail.title}</h3>
                        <p className="text-[11px] font-mono text-slate-500">
                          Doc ID: {docDetail.documentId}
                        </p>
                      </div>
                      <button
                        onClick={() =>
                          onOpenLabWithCode({
                            name: `${docDetail.title}.md`,
                            content: docDetail.plainText,
                          })
                        }
                        className="px-2.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800"
                      >
                        Open in Doc Lab
                      </button>
                    </div>
                    <pre className="flex-1 text-xs text-slate-700 whitespace-pre-wrap font-sans bg-slate-50 border border-slate-200 rounded-lg p-3 max-h-[360px] overflow-y-auto">
                      {docDetail.plainText}
                    </pre>
                  </div>
                ) : service === 'sheets' && sheetDetail ? (
                  <div className="space-y-3 flex-1 flex flex-col">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{sheetDetail.title}</h3>
                        <p className="text-[11px] font-mono text-slate-500">
                          Tabs: {sheetDetail.sheetNames.join(', ')} · {sheetDetail.values.length} rows
                        </p>
                      </div>
                    </div>
                    <div className="overflow-auto border border-slate-200 rounded-lg max-h-[260px]">
                      <table className="w-full text-xs text-left border-collapse">
                        <tbody>
                          {sheetDetail.values.length === 0 ? (
                            <tr>
                              <td className="p-4 text-slate-500">No cells in A1:M40.</td>
                            </tr>
                          ) : (
                            sheetDetail.values.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={
                                  rIdx === 0
                                    ? 'bg-slate-100 font-semibold text-slate-800 border-b border-slate-200'
                                    : 'border-b border-slate-100 text-slate-700'
                                }
                              >
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="px-2.5 py-1.5 border-r border-slate-100">
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                    {/* Confirmation-Gated Row Append */}
                    <div className="pt-2 border-t border-slate-100 flex items-center gap-2">
                      <input
                        value={appendRowText}
                        onChange={(e) => setAppendRowText(e.target.value)}
                        placeholder="Append row (comma-separated: Col1, Col2, Col3)..."
                        className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        onClick={requestAppendSheetRow}
                        disabled={!appendRowText.trim()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Append Row
                      </button>
                    </div>
                  </div>
                ) : service === 'slides' && slideDetail ? (
                  <div className="space-y-3 flex-1">
                    <h3 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-100">
                      {slideDetail.title} ({slideDetail.slides.length} slides)
                    </h3>
                    <div className="space-y-2 max-h-[360px] overflow-y-auto">
                      {slideDetail.slides.map((s) => (
                        <div
                          key={s.objectId}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-lg"
                        >
                          <div className="text-[11px] font-mono font-semibold text-indigo-700 mb-1">
                            Slide {s.index}
                          </div>
                          <p className="text-xs text-slate-700 whitespace-pre-wrap">{s.text}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : service === 'forms' && formDetail ? (
                  <div className="space-y-3 flex-1">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{formDetail.title}</h3>
                        <p className="text-[11px] font-mono text-slate-500">
                          {formDetail.questionCount} items · {formDetail.responseCount} responses
                        </p>
                      </div>
                      {formDetail.responderUri && (
                        <a
                          href={formDetail.responderUri}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
                        >
                          Open Form <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                        <div className="text-[11px] font-semibold uppercase text-slate-500 mb-2">
                          Questions
                        </div>
                        <ul className="space-y-1.5 text-xs text-slate-700">
                          {formDetail.questions.map((q, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              <span className="font-mono text-slate-400">{idx + 1}.</span>
                              <span>{q.title}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                        <div className="text-[11px] font-semibold uppercase text-slate-500 mb-2">
                          Recent Responses
                        </div>
                        {formDetail.recentResponses.length === 0 ? (
                          <p className="text-xs text-slate-500">No responses recorded yet.</p>
                        ) : (
                          <ul className="space-y-2 text-xs text-slate-700">
                            {formDetail.recentResponses.map((r) => (
                              <li key={r.responseId} className="pb-2 border-b border-slate-200/70 last:border-0">
                                <div className="font-mono text-[10px] text-slate-400">
                                  {formatDateShort(r.submittedAt)}
                                </div>
                                <div className="mt-0.5">{r.summary}</div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 flex-1 flex flex-col">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 truncate">
                          {selectedDriveFile.name}
                        </h3>
                        <p className="text-[11px] font-mono text-slate-500">
                          {selectedDriveFile.mimeType}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            onSendFileToEnclave({
                              name: selectedDriveFile.name,
                              content: driveFileText,
                              driveFileId: selectedDriveFile.id,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-md"
                        >
                          <Terminal className="w-3.5 h-3.5" />
                          Mount in Cloud Enclave
                        </button>
                        <button
                          onClick={() =>
                            onOpenLabWithCode({
                              name: selectedDriveFile.name,
                              content: driveFileText,
                            })
                          }
                          className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md"
                        >
                          Open in Doc Lab
                        </button>
                      </div>
                    </div>
                    <pre className="flex-1 text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 overflow-auto max-h-[360px] whitespace-pre-wrap">
                      {driveFileText || '(Empty or binary file)'}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* GMAIL */}
          {service === 'gmail' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-600">
                  Recent Messages ({gmailMessages.length})
                </div>
                <div className="divide-y divide-slate-100 max-h-[430px] overflow-y-auto">
                  {loading ? (
                    <div className="p-8 text-center text-xs text-slate-500">Loading Gmail...</div>
                  ) : gmailMessages.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">No messages matched.</div>
                  ) : (
                    gmailMessages.map((msg) => (
                      <div key={msg.id} className="p-3 hover:bg-slate-50">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {msg.subject}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {msg.date.slice(0, 16)}
                          </span>
                        </div>
                        <div className="text-[11px] text-indigo-700 mt-0.5 truncate">{msg.from}</div>
                        <p className="text-xs text-slate-600 mt-1 line-clamp-2">{msg.snippet}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 border border-slate-200 rounded-lg p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Compose Gmail Draft (Confirmation Gated)
                </h3>
                <input
                  value={draftTo}
                  onChange={(e) => setDraftTo(e.target.value)}
                  placeholder="To: recipient@example.com"
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
                />
                <input
                  value={draftSubject}
                  onChange={(e) => setDraftSubject(e.target.value)}
                  placeholder="Subject"
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
                />
                <textarea
                  value={draftBody}
                  onChange={(e) => setDraftBody(e.target.value)}
                  rows={7}
                  placeholder="Draft body..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50"
                />
                <button
                  onClick={requestCreateGmailDraft}
                  disabled={!draftTo.trim() || !draftSubject.trim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  Save as Gmail Draft
                </button>
              </div>
            </div>
          )}

          {/* CALENDAR */}
          {service === 'calendar' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-600">
                  Upcoming Events ({calendarEvents.length})
                </div>
                <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
                  {calendarEvents.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No upcoming events found.
                    </div>
                  ) : (
                    calendarEvents.map((ev) => (
                      <div key={ev.id} className="p-3 flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-slate-900">{ev.summary}</div>
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {formatDateShort(ev.start)} → {formatDateShort(ev.end)}
                          </div>
                          {ev.location && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{ev.location}</div>
                          )}
                        </div>
                        {ev.hangoutLink && (
                          <a
                            href={ev.hangoutLink}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 rounded-md hover:bg-indigo-100"
                          >
                            Join Meet
                          </a>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 border border-slate-200 rounded-lg p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Schedule Calendar Event
                </h3>
                <input
                  value={eventSummary}
                  onChange={(e) => setEventSummary(e.target.value)}
                  placeholder="Event title"
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="datetime-local"
                    value={eventStart}
                    onChange={(e) => setEventStart(e.target.value)}
                    className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 font-mono"
                  />
                  <input
                    type="number"
                    min={15}
                    max={480}
                    value={eventDurationMin}
                    onChange={(e) => setEventDurationMin(Number(e.target.value) || 45)}
                    className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 font-mono"
                    title="Duration (minutes)"
                  />
                </div>
                <textarea
                  value={eventDescription}
                  onChange={(e) => setEventDescription(e.target.value)}
                  rows={4}
                  placeholder="Agenda or notes..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50"
                />
                <button
                  onClick={requestCreateCalendarEvent}
                  disabled={!eventSummary.trim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Calendar Event
                </button>
              </div>
            </div>
          )}

          {/* TASKS */}
          {service === 'tasks' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-600">
                  Google Tasks ({tasks.length})
                </div>
                <div className="divide-y divide-slate-100 max-h-[400px] overflow-y-auto">
                  {tasks.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">No tasks found.</div>
                  ) : (
                    tasks.map((t) => (
                      <div key={t.id} className="p-3 flex items-start justify-between gap-2">
                        <div>
                          <div
                            className={`text-xs font-medium ${
                              t.status === 'completed'
                                ? 'line-through text-slate-400'
                                : 'text-slate-900'
                            }`}
                          >
                            {t.title}
                          </div>
                          {t.notes && <p className="text-[11px] text-slate-500 mt-0.5">{t.notes}</p>}
                        </div>
                        <span className="text-[10px] font-mono uppercase text-slate-400">
                          {t.status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 border border-slate-200 rounded-lg p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Add Google Task
                </h3>
                <input
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="Task title"
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
                />
                <textarea
                  value={newTaskNotes}
                  onChange={(e) => setNewTaskNotes(e.target.value)}
                  rows={4}
                  placeholder="Optional notes..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50"
                />
                <button
                  onClick={requestCreateTask}
                  disabled={!newTaskTitle.trim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Task
                </button>
              </div>
            </div>
          )}

          {/* PEOPLE / CONTACTS */}
          {service === 'people' && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Email</th>
                    <th className="px-3 py-2">Phone</th>
                    <th className="px-3 py-2">Organization</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {contacts.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-500">
                        No contacts returned for this account.
                      </td>
                    </tr>
                  ) : (
                    contacts.map((c) => (
                      <tr key={c.resourceName} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-900">{c.displayName}</td>
                        <td className="px-3 py-2 font-mono text-slate-600">{c.email}</td>
                        <td className="px-3 py-2 font-mono text-slate-600">{c.phone}</td>
                        <td className="px-3 py-2 text-slate-600">{c.organization}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* MEET */}
          {service === 'meet' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Google Meet Space Provisioning
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Create a dedicated Google Meet room link for live collaboration with explicit confirmation.
                  </p>
                </div>
                <button
                  onClick={requestCreateMeetSpace}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg"
                >
                  <Video className="w-3.5 h-3.5" />
                  Create Meet Space
                </button>
              </div>
              {createdMeetSpaces.length > 0 && (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {createdMeetSpaces.map((space) => (
                    <div
                      key={space.name}
                      className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900 font-mono">
                          {space.meetingCode || space.name}
                        </div>
                        <a
                          href={space.meetingUri}
                          target="_blank"
                          rel="noreferrer"
                          className="text-indigo-600 hover:underline font-mono text-[11px]"
                        >
                          {space.meetingUri}
                        </a>
                      </div>
                      <button
                        onClick={() => void navigator.clipboard.writeText(space.meetingUri)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700"
                      >
                        <Copy className="w-3 h-3" />
                        Copy Link
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* CHAT */}
          {service === 'chat' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-4 border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-600">
                  Chat Spaces ({chatSpaces.length})
                </div>
                <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                  {chatSpaces.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No Google Chat spaces available for this account.
                    </div>
                  ) : (
                    chatSpaces.map((sp) => (
                      <button
                        key={sp.name}
                        onClick={() => void handleSelectChatSpace(sp)}
                        className={`w-full text-left px-3 py-2.5 text-xs ${
                          selectedChatSpace?.name === sp.name
                            ? 'bg-indigo-50 text-indigo-900 font-semibold'
                            : 'hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <div className="truncate">{sp.displayName}</div>
                        <div className="text-[10px] font-mono text-slate-400">{sp.spaceType}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
              <div className="lg:col-span-8 border border-slate-200 rounded-lg p-4">
                {!selectedChatSpace ? (
                  <div className="h-64 flex items-center justify-center text-xs text-slate-500">
                    Select a Google Chat space on the left to inspect messages.
                  </div>
                ) : readingFile ? (
                  <div className="h-64 flex items-center justify-center text-xs text-slate-500 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading messages...
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[360px] overflow-y-auto">
                    {chatMessages.length === 0 ? (
                      <p className="text-xs text-slate-500">No recent messages in this space.</p>
                    ) : (
                      chatMessages.map((m) => (
                        <div key={m.name} className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-slate-800">{m.senderName}</span>
                            <span className="font-mono text-slate-400">
                              {formatDateShort(m.createTime)}
                            </span>
                          </div>
                          <p className="text-slate-700 mt-1 whitespace-pre-wrap">{m.text}</p>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mandatory Explicit Confirmation Modal for Workspace Mutations */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{pendingConfirm.title}</h3>
                <p className="text-xs text-slate-600 mt-1">{pendingConfirm.description}</p>
              </div>
              <button
                onClick={() => !confirmBusy && setPendingConfirm(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5 text-xs">
              {pendingConfirm.details.map((d) => (
                <div key={d.label} className="flex items-start justify-between gap-3">
                  <span className="text-slate-500 shrink-0">{d.label}:</span>
                  <span className="font-mono text-slate-800 text-right break-all">{d.value}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => setPendingConfirm(null)}
                disabled={confirmBusy}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() => void runConfirmedAction()}
                disabled={confirmBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
              >
                {confirmBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
