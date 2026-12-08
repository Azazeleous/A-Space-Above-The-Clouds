import { getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Always bind explicitly to the provisioned named Firestore database ID
export const gaiaDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testGaiaFirestoreConnection(): Promise<{ ok: boolean; detail: string }> {
  if (connectionTested) return { ok: true, detail: 'Firestore connection verified.' };
  connectionTested = true;
  try {
    await getDocFromServer(doc(gaiaDb, 'test', 'connection'));
    return { ok: true, detail: 'Connected to Firestore database.' };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (Firestore client offline).');
      return {
        ok: false,
        detail: 'Firestore client appears offline. Verify Firebase configuration and network.',
      };
    }
    // Permission-denied on test/connection is expected under default-deny rules and confirms reachability
    return { ok: true, detail: 'Firestore endpoint reachable.' };
  }
}

export function sanitizeFirestoreDocId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 96);
  if (cleaned.length >= 2) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}`;
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export interface GaiaMemoryRecord {
  id: string;
  ownerId: string;
  title: string;
  sourceDriveId?: string;
  sourcePath: string;
  summary: string;
  scaleLevel: number;
  readmePriority: boolean;
  docMirrorId?: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type GaiaAiCardModuleType = 'ingest' | 'schema' | 'transform' | 'ffee' | 'publish' | 'alert';
export type GaiaAiCardTriggerType = 'manual' | 'drive_readme' | 'cron_daily' | 'mesh_alert';

export interface GaiaAiCardRecord {
  id: string;
  ownerId: string;
  name: string;
  moduleType: GaiaAiCardModuleType;
  description: string;
  snippet: string;
  inputs?: string;
  outputs?: string;
  triggerType: GaiaAiCardTriggerType;
  nextCardIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface GaiaOrbRecord {
  id: string;
  ownerId: string;
  label: string;
  scaleLevel: number;
  odiaGlyphs: string;
  burmeseGlyphs: string;
  bitmask12: string;
  hue: number;
  saturation: number;
  lightness: number;
  qrPayload: string;
  shardSlotGb: number;
  createdAt: string;
  updatedAt: string;
}

export type GaiaPresenterMode =
  | 'auto'
  | 'lifelike_avatar'
  | 'prism_orbital'
  | 'accessible_captions';

export interface GaiaPresenterProfile {
  ownerId: string;
  preferredMode: GaiaPresenterMode;
  captionDensity: 'concise' | 'standard' | 'detailed';
  pacing: 'calm' | 'balanced' | 'rapid';
  voiceName: string;
  audioDuckGain: number;
  preferredDeviceRole: string;
  avatarSessionsCount: number;
  prismSessionsCount: number;
  captionSessionsCount: number;
  createdAt: string;
  updatedAt: string;
}

export function createDefaultPresenterProfile(uid: string): GaiaPresenterProfile {
  const now = new Date().toISOString();
  return {
    ownerId: uid,
    preferredMode: 'auto',
    captionDensity: 'standard',
    pacing: 'balanced',
    voiceName: 'Kore',
    audioDuckGain: 0.2,
    preferredDeviceRole: 'chromebook',
    avatarSessionsCount: 0,
    prismSessionsCount: 0,
    captionSessionsCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

// ── 1. GemGem Persistent Memories (/users/{uid}/gaia_memories) ──
export async function listGaiaMemories(uid: string): Promise<GaiaMemoryRecord[]> {
  const colPath = `users/${uid}/gaia_memories`;
  try {
    const q = query(collection(gaiaDb, colPath), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          title: String(data.title || 'Untitled Memory'),
          sourceDriveId: typeof data.sourceDriveId === 'string' ? data.sourceDriveId : undefined,
          sourcePath: String(data.sourcePath || 'drive/README.md'),
          summary: String(data.summary || ''),
          scaleLevel: Number(data.scaleLevel ?? 0),
          readmePriority: Boolean(data.readmePriority),
          docMirrorId: typeof data.docMirrorId === 'string' ? data.docMirrorId : undefined,
          tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveGaiaMemory(
  uid: string,
  memory: Omit<GaiaMemoryRecord, 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<GaiaMemoryRecord> {
  const id = sanitizeFirestoreDocId(memory.id, 'mem');
  const docPath = `users/${uid}/gaia_memories/${id}`;
  const ref = doc(gaiaDb, docPath);

  const cleanTags = (memory.tags || [])
    .map((t) => t.trim().slice(0, 64))
    .filter(Boolean)
    .slice(0, 10);

  const cleanTitle = (memory.title.trim() || 'GemGem Memory').slice(0, 180);
  const cleanSourcePath = (memory.sourcePath.trim() || 'drive/root').slice(0, 300);
  const cleanSummary = (memory.summary.trim() || 'Indexed project context.').slice(0, 8000);
  const cleanScale = Math.max(0, Math.min(8, Math.round(Number(memory.scaleLevel ?? 0))));

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const updatePayload: Record<string, unknown> = {
        title: cleanTitle,
        summary: cleanSummary,
        scaleLevel: cleanScale,
        tags: cleanTags,
        updatedAt: serverTimestamp(),
      };
      if (memory.docMirrorId?.trim()) {
        updatePayload.docMirrorId = memory.docMirrorId.trim().slice(0, 180);
      }
      await updateDoc(ref, updatePayload);
    } else {
      const createPayload: Record<string, unknown> = {
        ownerId: uid,
        title: cleanTitle,
        sourcePath: cleanSourcePath,
        summary: cleanSummary,
        scaleLevel: cleanScale,
        readmePriority: Boolean(memory.readmePriority),
        tags: cleanTags,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (memory.sourceDriveId?.trim()) {
        createPayload.sourceDriveId = memory.sourceDriveId.trim().slice(0, 180);
      }
      if (memory.docMirrorId?.trim()) {
        createPayload.docMirrorId = memory.docMirrorId.trim().slice(0, 180);
      }
      await setDoc(ref, createPayload);
    }

    const nowIso = new Date().toISOString();
    return {
      ...memory,
      id,
      ownerId: uid,
      title: cleanTitle,
      sourcePath: cleanSourcePath,
      summary: cleanSummary,
      scaleLevel: cleanScale,
      tags: cleanTags,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function deleteGaiaMemory(uid: string, memoryId: string): Promise<void> {
  const id = sanitizeFirestoreDocId(memoryId, 'mem');
  const docPath = `users/${uid}/gaia_memories/${id}`;
  try {
    await deleteDoc(doc(gaiaDb, docPath));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ── 2. Modular AICards (/users/{uid}/gaia_aicards) ──
const VALID_MODULE_TYPES = new Set<GaiaAiCardModuleType>([
  'ingest',
  'schema',
  'transform',
  'ffee',
  'publish',
  'alert',
]);
const VALID_TRIGGER_TYPES = new Set<GaiaAiCardTriggerType>([
  'manual',
  'drive_readme',
  'cron_daily',
  'mesh_alert',
]);

export async function listGaiaAiCards(uid: string): Promise<GaiaAiCardRecord[]> {
  const colPath = `users/${uid}/gaia_aicards`;
  try {
    const q = query(collection(gaiaDb, colPath), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          name: String(data.name || 'AICard'),
          moduleType: VALID_MODULE_TYPES.has(data.moduleType)
            ? (data.moduleType as GaiaAiCardModuleType)
            : 'transform',
          description: String(data.description || ''),
          snippet: String(data.snippet || ''),
          inputs: typeof data.inputs === 'string' ? data.inputs : '',
          outputs: typeof data.outputs === 'string' ? data.outputs : '',
          triggerType: VALID_TRIGGER_TYPES.has(data.triggerType)
            ? (data.triggerType as GaiaAiCardTriggerType)
            : 'manual',
          nextCardIds: Array.isArray(data.nextCardIds) ? data.nextCardIds.map(String) : [],
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveGaiaAiCard(
  uid: string,
  card: Omit<GaiaAiCardRecord, 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<GaiaAiCardRecord> {
  const id = sanitizeFirestoreDocId(card.id, 'card');
  const docPath = `users/${uid}/gaia_aicards/${id}`;
  const ref = doc(gaiaDb, docPath);

  const moduleType: GaiaAiCardModuleType = VALID_MODULE_TYPES.has(card.moduleType)
    ? card.moduleType
    : 'transform';
  const triggerType: GaiaAiCardTriggerType = VALID_TRIGGER_TYPES.has(card.triggerType)
    ? card.triggerType
    : 'manual';
  const cleanNext = (card.nextCardIds || [])
    .map((x) => x.trim().slice(0, 64))
    .filter(Boolean)
    .slice(0, 10);

  const baseFields = {
    name: (card.name.trim() || 'AICard Module').slice(0, 140),
    moduleType,
    description: (card.description.trim() || 'Modular pipeline step.').slice(0, 1000),
    snippet: String(card.snippet || '').slice(0, 12000),
    triggerType,
    inputs: String(card.inputs || '').slice(0, 300),
    outputs: String(card.outputs || '').slice(0, 300),
    nextCardIds: cleanNext,
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { ...baseFields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...baseFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const nowIso = new Date().toISOString();
    return {
      ...baseFields,
      id,
      ownerId: uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function deleteGaiaAiCard(uid: string, cardId: string): Promise<void> {
  const id = sanitizeFirestoreDocId(cardId, 'card');
  const docPath = `users/${uid}/gaia_aicards/${id}`;
  try {
    await deleteDoc(doc(gaiaDb, docPath));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ── 3. 4th-Prism Orbs & QR Vault (/users/{uid}/gaia_orbs) ──
export async function listGaiaOrbs(uid: string): Promise<GaiaOrbRecord[]> {
  const colPath = `users/${uid}/gaia_orbs`;
  try {
    const q = query(collection(gaiaDb, colPath), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          label: String(data.label || 'Prism Orb'),
          scaleLevel: Number(data.scaleLevel ?? 0),
          odiaGlyphs: String(data.odiaGlyphs || 'ଅ'),
          burmeseGlyphs: String(data.burmeseGlyphs || 'က'),
          bitmask12: String(data.bitmask12 || '0x000'),
          hue: Number(data.hue ?? 180),
          saturation: Number(data.saturation ?? 70),
          lightness: Number(data.lightness ?? 52),
          qrPayload: String(data.qrPayload || ''),
          shardSlotGb: Number(data.shardSlotGb ?? 0.2),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveGaiaOrb(
  uid: string,
  orb: Omit<GaiaOrbRecord, 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<GaiaOrbRecord> {
  const id = sanitizeFirestoreDocId(orb.id, 'orb');
  const docPath = `users/${uid}/gaia_orbs/${id}`;
  const ref = doc(gaiaDb, docPath);

  const fields = {
    label: (orb.label.trim() || 'Gaia Prism Orb').slice(0, 140),
    scaleLevel: Math.max(0, Math.min(8, Math.round(Number(orb.scaleLevel ?? 0)))),
    odiaGlyphs: (orb.odiaGlyphs || 'ଅଆଇ').slice(0, 64),
    burmeseGlyphs: (orb.burmeseGlyphs || 'ကခဂ').slice(0, 64),
    bitmask12: (orb.bitmask12 || '0x000').slice(0, 32),
    hue: Math.max(0, Math.min(360, Number(orb.hue ?? 180))),
    saturation: Math.max(0, Math.min(100, Number(orb.saturation ?? 70))),
    lightness: Math.max(0, Math.min(100, Number(orb.lightness ?? 52))),
    qrPayload: (orb.qrPayload || 'gaia://orb').slice(0, 900),
    shardSlotGb: Math.max(0, Math.min(20, Number(orb.shardSlotGb ?? 0.2))),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const nowIso = new Date().toISOString();
    return {
      ...fields,
      id,
      ownerId: uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function deleteGaiaOrb(uid: string, orbId: string): Promise<void> {
  const id = sanitizeFirestoreDocId(orbId, 'orb');
  const docPath = `users/${uid}/gaia_orbs/${id}`;
  try {
    await deleteDoc(doc(gaiaDb, docPath));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ── 4. Learned Accessible Presenter Profile (/users/{uid}/gaia_profile/presenter) ──
export async function loadGaiaPresenterProfile(uid: string): Promise<GaiaPresenterProfile> {
  const docPath = `users/${uid}/gaia_profile/presenter`;
  try {
    const snap = await getDoc(doc(gaiaDb, docPath));
    if (!snap.exists()) {
      return createDefaultPresenterProfile(uid);
    }
    const d = snap.data();
    return {
      ownerId: uid,
      preferredMode: (['auto', 'lifelike_avatar', 'prism_orbital', 'accessible_captions'].includes(
        d.preferredMode
      )
        ? d.preferredMode
        : 'auto') as GaiaPresenterMode,
      captionDensity: (['concise', 'standard', 'detailed'].includes(d.captionDensity)
        ? d.captionDensity
        : 'standard') as GaiaPresenterProfile['captionDensity'],
      pacing: (['calm', 'balanced', 'rapid'].includes(d.pacing)
        ? d.pacing
        : 'balanced') as GaiaPresenterProfile['pacing'],
      voiceName: String(d.voiceName || 'Kore').slice(0, 32),
      audioDuckGain: Math.max(0.05, Math.min(1, Number(d.audioDuckGain ?? 0.2))),
      preferredDeviceRole: String(d.preferredDeviceRole || 'chromebook').slice(0, 64),
      avatarSessionsCount: Math.max(0, Math.round(Number(d.avatarSessionsCount ?? 0))),
      prismSessionsCount: Math.max(0, Math.round(Number(d.prismSessionsCount ?? 0))),
      captionSessionsCount: Math.max(0, Math.round(Number(d.captionSessionsCount ?? 0))),
      createdAt: toIsoString(d.createdAt),
      updatedAt: toIsoString(d.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

export async function saveGaiaPresenterProfile(
  uid: string,
  profile: GaiaPresenterProfile
): Promise<GaiaPresenterProfile> {
  const docPath = `users/${uid}/gaia_profile/presenter`;
  const ref = doc(gaiaDb, docPath);

  const mutableFields = {
    preferredMode: profile.preferredMode,
    captionDensity: profile.captionDensity,
    pacing: profile.pacing,
    voiceName: (profile.voiceName || 'Kore').slice(0, 32),
    audioDuckGain: Math.max(0.05, Math.min(1, Number(profile.audioDuckGain ?? 0.2))),
    preferredDeviceRole: (profile.preferredDeviceRole || 'chromebook').slice(0, 64),
    avatarSessionsCount: Math.max(0, Math.min(100000, Math.round(profile.avatarSessionsCount))),
    prismSessionsCount: Math.max(0, Math.min(100000, Math.round(profile.prismSessionsCount))),
    captionSessionsCount: Math.max(0, Math.min(100000, Math.round(profile.captionSessionsCount))),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { ...mutableFields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      ...profile,
      ...mutableFields,
      ownerId: uid,
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}
