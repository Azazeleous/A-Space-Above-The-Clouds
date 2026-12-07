// Full client-side Google Workspace REST API client (strictly uses in-memory OAuth access token)

export interface WorkspaceDriveItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  shared?: boolean;
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
}

export interface WorkspaceDocDetail {
  documentId: string;
  title: string;
  plainText: string;
  revisionId?: string;
}

export interface WorkspaceSheetDetail {
  spreadsheetId: string;
  title: string;
  sheetNames: string[];
  values: string[][];
}

export interface WorkspaceSlideDetail {
  presentationId: string;
  title: string;
  slides: Array<{ index: number; objectId: string; text: string }>;
}

export interface WorkspaceGmailMessage {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
}

export interface WorkspaceCalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  location?: string;
  htmlLink?: string;
  hangoutLink?: string;
}

export interface WorkspaceTaskList {
  id: string;
  title: string;
}

export interface WorkspaceTaskItem {
  id: string;
  title: string;
  status: 'needsAction' | 'completed';
  due?: string;
  notes?: string;
}

export interface WorkspaceContact {
  resourceName: string;
  displayName: string;
  email: string;
  phone: string;
  organization: string;
}

export interface WorkspaceFormDetail {
  formId: string;
  title: string;
  description: string;
  responderUri?: string;
  questionCount: number;
  questions: Array<{ title: string; type: string }>;
  responseCount: number;
  recentResponses: Array<{ responseId: string; submittedAt: string; summary: string }>;
}

export interface WorkspaceMeetSpace {
  name: string;
  meetingUri: string;
  meetingCode: string;
}

export interface WorkspaceChatSpace {
  name: string;
  displayName: string;
  spaceType: string;
}

export interface WorkspaceChatMessage {
  name: string;
  senderName: string;
  text: string;
  createTime: string;
}

async function googleApiFetch<T>(
  accessToken: string,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const msg =
      (errBody as { error?: { message?: string } })?.error?.message ||
      `Google API request failed (HTTP ${res.status}).`;
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

// ── 1. GOOGLE DRIVE (My Drive, Shared with me, Shared Drives, Content Read) ──
export async function listWorkspaceDriveFiles(
  accessToken: string,
  options?: {
    scope?: 'my_drive' | 'shared_with_me' | 'shared_drives' | 'docs' | 'sheets' | 'slides' | 'forms';
    query?: string;
    folderId?: string;
    pageSize?: number;
  }
): Promise<WorkspaceDriveItem[]> {
  const clauses: string[] = ['trashed = false'];
  const scope = options?.scope || 'my_drive';

  if (scope === 'shared_with_me') {
    clauses.push('sharedWithMe = true');
  } else if (scope === 'docs') {
    clauses.push("mimeType = 'application/vnd.google-apps.document'");
  } else if (scope === 'sheets') {
    clauses.push("mimeType = 'application/vnd.google-apps.spreadsheet'");
  } else if (scope === 'slides') {
    clauses.push("mimeType = 'application/vnd.google-apps.presentation'");
  } else if (scope === 'forms') {
    clauses.push("mimeType = 'application/vnd.google-apps.form'");
  } else if (options?.folderId) {
    clauses.push(`'${options.folderId.replace(/'/g, '')}' in parents`);
  }

  if (options?.query?.trim()) {
    const safeQ = options.query.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`name contains '${safeQ}'`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    pageSize: String(options?.pageSize ?? 40),
    orderBy: 'modifiedTime desc',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
    fields:
      'files(id,name,mimeType,modifiedTime,size,webViewLink,shared,owners(displayName,emailAddress))',
  });

  if (scope === 'shared_drives') {
    params.set('corpora', 'allDrives');
  }

  const data = await googleApiFetch<{ files?: WorkspaceDriveItem[] }>(
    accessToken,
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );
  return data.files ?? [];
}

export async function readDriveTextContent(
  accessToken: string,
  fileId: string,
  mimeType: string
): Promise<string> {
  const isGoogleDoc = mimeType === 'application/vnd.google-apps.document';
  const isGoogleSheet = mimeType === 'application/vnd.google-apps.spreadsheet';
  const isGoogleSlide = mimeType === 'application/vnd.google-apps.presentation';

  const url = isGoogleDoc
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`
    : isGoogleSheet
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/csv`
      : isGoogleSlide
        ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`
        : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (!res.ok) throw new Error(`Unable to read Drive file (HTTP ${res.status}).`);
  const text = await res.text();
  return text.slice(0, 120_000);
}

// ── 2. GOOGLE DOCS ──
export async function fetchGoogleDocDetail(
  accessToken: string,
  documentId: string
): Promise<WorkspaceDocDetail> {
  const doc = await googleApiFetch<{
    documentId: string;
    title?: string;
    revisionId?: string;
    body?: {
      content?: Array<{
        paragraph?: {
          elements?: Array<{ textRun?: { content?: string } }>;
        };
      }>;
    };
  }>(accessToken, `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`);

  const lines: string[] = [];
  for (const block of doc.body?.content ?? []) {
    const runs = block.paragraph?.elements ?? [];
    const text = runs.map((el) => el.textRun?.content ?? '').join('');
    if (text) lines.push(text);
  }

  return {
    documentId: doc.documentId,
    title: doc.title || 'Untitled Document',
    revisionId: doc.revisionId,
    plainText: lines.join('').trim() || '(Empty Google Doc)',
  };
}

// ── 3. GOOGLE SHEETS ──
export async function fetchGoogleSheetDetail(
  accessToken: string,
  spreadsheetId: string
): Promise<WorkspaceSheetDetail> {
  const meta = await googleApiFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,properties.title,sheets.properties.title`
  );

  const sheetNames = (meta.sheets ?? [])
    .map((s) => s.properties?.title)
    .filter((t): t is string => Boolean(t));
  const firstSheet = sheetNames[0] || 'Sheet1';

  const rangeRes = await googleApiFetch<{ values?: string[][] }>(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${firstSheet}!A1:M40`)}`
  );

  return {
    spreadsheetId: meta.spreadsheetId,
    title: meta.properties?.title || 'Untitled Spreadsheet',
    sheetNames,
    values: rangeRes.values ?? [],
  };
}

export async function appendGoogleSheetRow(
  accessToken: string,
  spreadsheetId: string,
  sheetName: string,
  rowValues: string[]
): Promise<void> {
  await googleApiFetch(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${sheetName}!A1`)}:append?valueInputOption=USER_ENTERED`,
    {
      method: 'POST',
      body: JSON.stringify({ values: [rowValues] }),
    }
  );
}

// ── 4. GOOGLE SLIDES ──
export async function fetchGoogleSlideDetail(
  accessToken: string,
  presentationId: string
): Promise<WorkspaceSlideDetail> {
  const pres = await googleApiFetch<{
    presentationId: string;
    title?: string;
    slides?: Array<{
      objectId?: string;
      pageElements?: Array<{
        shape?: {
          text?: {
            textElements?: Array<{ textRun?: { content?: string } }>;
          };
        };
      }>;
    }>;
  }>(
    accessToken,
    `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(presentationId)}`
  );

  const slides = (pres.slides ?? []).map((slide, idx) => {
    const parts: string[] = [];
    for (const el of slide.pageElements ?? []) {
      for (const te of el.shape?.text?.textElements ?? []) {
        if (te.textRun?.content) parts.push(te.textRun.content);
      }
    }
    return {
      index: idx + 1,
      objectId: slide.objectId || `slide-${idx + 1}`,
      text: parts.join('').trim() || '(Visual slide)',
    };
  });

  return {
    presentationId: pres.presentationId,
    title: pres.title || 'Untitled Presentation',
    slides,
  };
}

// ── 5. GMAIL ──
export async function listGmailMessages(
  accessToken: string,
  query = '',
  maxResults = 15
): Promise<WorkspaceGmailMessage[]> {
  const params = new URLSearchParams({ maxResults: String(maxResults) });
  if (query.trim()) params.set('q', query.trim());

  const listRes = await googleApiFetch<{ messages?: Array<{ id: string; threadId: string }> }>(
    accessToken,
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`
  );

  const ids = (listRes.messages ?? []).slice(0, 12);
  const details = await Promise.all(
    ids.map(async (m) => {
      try {
        const msg = await googleApiFetch<{
          id: string;
          threadId: string;
          snippet?: string;
          payload?: { headers?: Array<{ name?: string; value?: string }> };
        }>(
          accessToken,
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
            m.id
          )}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`
        );
        const headers = msg.payload?.headers ?? [];
        const getH = (n: string) =>
          headers.find((h) => h.name?.toLowerCase() === n.toLowerCase())?.value || '';
        return {
          id: msg.id,
          threadId: msg.threadId,
          subject: getH('Subject') || '(No Subject)',
          from: getH('From') || 'Unknown Sender',
          date: getH('Date') || '',
          snippet: msg.snippet || '',
        };
      } catch {
        return null;
      }
    })
  );

  return details.filter((d): d is WorkspaceGmailMessage => Boolean(d));
}

export async function createGmailDraft(
  accessToken: string,
  to: string,
  subject: string,
  body: string
): Promise<{ id: string }> {
  const rawMime = [
    `To: ${to.replace(/[\r\n]/g, '')}`,
    `Subject: ${subject.replace(/[\r\n]/g, '')}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body,
  ].join('\r\n');

  const encoded = btoa(unescape(encodeURIComponent(rawMime)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  return googleApiFetch<{ id: string }>(
    accessToken,
    'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
    {
      method: 'POST',
      body: JSON.stringify({ message: { raw: encoded } }),
    }
  );
}

// ── 6. GOOGLE CALENDAR ──
export async function listCalendarEvents(
  accessToken: string,
  maxResults = 20
): Promise<WorkspaceCalendarEvent[]> {
  const params = new URLSearchParams({
    timeMin: new Date().toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(maxResults),
  });

  const data = await googleApiFetch<{
    items?: Array<{
      id: string;
      summary?: string;
      location?: string;
      htmlLink?: string;
      hangoutLink?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
    }>;
  }>(
    accessToken,
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`
  );

  return (data.items ?? []).map((ev) => ({
    id: ev.id,
    summary: ev.summary || '(Untitled Event)',
    start: ev.start?.dateTime || ev.start?.date || '',
    end: ev.end?.dateTime || ev.end?.date || '',
    location: ev.location,
    htmlLink: ev.htmlLink,
    hangoutLink: ev.hangoutLink,
  }));
}

export async function createCalendarEvent(
  accessToken: string,
  payload: { summary: string; description?: string; startIso: string; endIso: string }
): Promise<WorkspaceCalendarEvent> {
  const created = await googleApiFetch<{
    id: string;
    summary?: string;
    htmlLink?: string;
    start?: { dateTime?: string };
    end?: { dateTime?: string };
  }>(accessToken, 'https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    body: JSON.stringify({
      summary: payload.summary,
      description: payload.description || '',
      start: { dateTime: payload.startIso },
      end: { dateTime: payload.endIso },
    }),
  });

  return {
    id: created.id,
    summary: created.summary || payload.summary,
    start: created.start?.dateTime || payload.startIso,
    end: created.end?.dateTime || payload.endIso,
    htmlLink: created.htmlLink,
  };
}

// ── 7. GOOGLE TASKS ──
export async function listGoogleTasks(accessToken: string): Promise<{
  lists: WorkspaceTaskList[];
  tasks: WorkspaceTaskItem[];
  activeListId: string;
}> {
  const listsRes = await googleApiFetch<{ items?: WorkspaceTaskList[] }>(
    accessToken,
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=10'
  );
  const lists = listsRes.items ?? [];
  const activeListId = lists[0]?.id || '@default';

  const tasksRes = await googleApiFetch<{ items?: WorkspaceTaskItem[] }>(
    accessToken,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      activeListId
    )}/tasks?maxResults=30&showCompleted=true`
  );

  return {
    lists,
    activeListId,
    tasks: tasksRes.items ?? [],
  };
}

export async function createGoogleTask(
  accessToken: string,
  listId: string,
  title: string,
  notes?: string
): Promise<WorkspaceTaskItem> {
  return googleApiFetch<WorkspaceTaskItem>(
    accessToken,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify({ title, notes: notes || '' }),
    }
  );
}

// ── 8. GOOGLE PEOPLE (CONTACTS) ──
export async function listGoogleContacts(accessToken: string): Promise<WorkspaceContact[]> {
  const data = await googleApiFetch<{
    connections?: Array<{
      resourceName: string;
      names?: Array<{ displayName?: string }>;
      emailAddresses?: Array<{ value?: string }>;
      phoneNumbers?: Array<{ value?: string }>;
      organizations?: Array<{ name?: string }>;
    }>;
  }>(
    accessToken,
    'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,organizations&pageSize=30'
  );

  return (data.connections ?? []).map((c) => ({
    resourceName: c.resourceName,
    displayName: c.names?.[0]?.displayName || 'Unnamed Contact',
    email: c.emailAddresses?.[0]?.value || '—',
    phone: c.phoneNumbers?.[0]?.value || '—',
    organization: c.organizations?.[0]?.name || '—',
  }));
}

// ── 9. GOOGLE FORMS ──
export async function fetchGoogleFormDetail(
  accessToken: string,
  formId: string
): Promise<WorkspaceFormDetail> {
  const [form, responses] = await Promise.all([
    googleApiFetch<{
      formId: string;
      responderUri?: string;
      info?: { title?: string; description?: string };
      items?: Array<{
        title?: string;
        questionItem?: { question?: Record<string, unknown> };
      }>;
    }>(accessToken, `https://forms.googleapis.com/v1/forms/${encodeURIComponent(formId)}`),
    googleApiFetch<{
      responses?: Array<{
        responseId?: string;
        lastSubmittedTime?: string;
        answers?: Record<string, { textAnswers?: { answers?: Array<{ value?: string }> } }>;
      }>;
    }>(
      accessToken,
      `https://forms.googleapis.com/v1/forms/${encodeURIComponent(formId)}/responses`
    ).catch(() => ({ responses: [] })),
  ]);

  const questions = (form.items ?? []).map((item) => ({
    title: item.title || 'Untitled Question',
    type: item.questionItem ? 'Question' : 'Section',
  }));

  const recentResponses = (responses.responses ?? []).slice(0, 10).map((r, i) => {
    const firstAnswers = Object.values(r.answers ?? {})
      .flatMap((a) => a.textAnswers?.answers?.map((x) => x.value || '') ?? [])
      .filter(Boolean)
      .slice(0, 3)
      .join(' · ');
    return {
      responseId: r.responseId || `resp-${i + 1}`,
      submittedAt: r.lastSubmittedTime || '',
      summary: firstAnswers || '(Structured response recorded)',
    };
  });

  return {
    formId: form.formId,
    title: form.info?.title || 'Untitled Form',
    description: form.info?.description || '',
    responderUri: form.responderUri,
    questionCount: questions.length,
    questions,
    responseCount: responses.responses?.length ?? 0,
    recentResponses,
  };
}

// ── 10. GOOGLE MEET ──
export async function createGoogleMeetSpace(accessToken: string): Promise<WorkspaceMeetSpace> {
  const space = await googleApiFetch<{
    name?: string;
    meetingUri?: string;
    meetingCode?: string;
  }>(accessToken, 'https://meet.googleapis.com/v2/spaces', {
    method: 'POST',
    body: JSON.stringify({}),
  });

  return {
    name: space.name || 'spaces/created',
    meetingUri: space.meetingUri || '',
    meetingCode: space.meetingCode || '',
  };
}

// ── 11. GOOGLE CHAT ──
export async function listGoogleChatSpaces(accessToken: string): Promise<WorkspaceChatSpace[]> {
  const data = await googleApiFetch<{
    spaces?: Array<{ name?: string; displayName?: string; spaceType?: string }>;
  }>(accessToken, 'https://chat.googleapis.com/v1/spaces?pageSize=25');

  return (data.spaces ?? []).map((s) => ({
    name: s.name || '',
    displayName: s.displayName || s.name || 'Direct / Unnamed Space',
    spaceType: s.spaceType || 'SPACE',
  }));
}

export async function listGoogleChatMessages(
  accessToken: string,
  spaceName: string
): Promise<WorkspaceChatMessage[]> {
  const cleanSpace = spaceName.startsWith('spaces/') ? spaceName : `spaces/${spaceName}`;
  const data = await googleApiFetch<{
    messages?: Array<{
      name?: string;
      text?: string;
      createTime?: string;
      sender?: { displayName?: string; name?: string };
    }>;
  }>(accessToken, `https://chat.googleapis.com/v1/${cleanSpace}/messages?pageSize=20`);

  return (data.messages ?? []).map((m) => ({
    name: m.name || '',
    senderName: m.sender?.displayName || m.sender?.name || 'Member',
    text: m.text || '(Attachment / Card)',
    createTime: m.createTime || '',
  }));
}
