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

// ── 5. GemGem Persistent Secret Vault (/users/{uid}/gaia_secrets) ──
export type SecretRbacScope =
  | 'owner_admin'
  | 'enclave_operator'
  | 'dlp_auditor'
  | 'readonly_mount';

export type SecretCategory =
  | 'api_key'
  | 'oauth_secret'
  | 'endpoint_url'
  | 'device_token'
  | 'env_config';

export interface GaiaSecretRecord {
  id: string;
  ownerId: string;
  envKey: string;
  encryptedValue: string;
  iv: string;
  salt: string;
  maskedPreview: string;
  sha256Fingerprint: string;
  sourceDriveId?: string;
  sourcePath: string;
  rbacScope: SecretRbacScope;
  category: SecretCategory;
  createdAt: string;
  updatedAt: string;
}

export interface EnclavePolicyRecord {
  id: string;
  ownerId: string;
  defaultRole: SecretRbacScope;
  dlpMode: 'enforce_block' | 'auto_redact' | 'audit_warn';
  blockedPatterns: string[];
  autoCleanupEnabled: boolean;
  cacheThresholdMb: number;
  mountAccessLevel: 'read_write' | 'read_only' | 'isolated_sync';
  createdAt: string;
  updatedAt: string;
}

const VALID_SCOPES = new Set<SecretRbacScope>([
  'owner_admin',
  'enclave_operator',
  'dlp_auditor',
  'readonly_mount',
]);
const VALID_SECRET_CATEGORIES = new Set<SecretCategory>([
  'api_key',
  'oauth_secret',
  'endpoint_url',
  'device_token',
  'env_config',
]);

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function maskSecretPreview(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return '••••';
  if (trimmed.length <= 6) return '••••••';
  if (trimmed.length <= 12) return `${trimmed.slice(0, 2)}••••${trimmed.slice(-2)}`;
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export async function computeTextSha256Hex(rawValue: string): Promise<string> {
  const data = new TextEncoder().encode(rawValue);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveVaultAesKey(
  passphrase: string,
  salt: Uint8Array
): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 120_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecretValue(
  plaintext: string,
  passphrase: string
): Promise<{ encryptedValue: string; iv: string; salt: string }> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Vault passphrase must be at least 6 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveVaultAesKey(passphrase, salt);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext)
  );
  return {
    encryptedValue: bytesToBase64(new Uint8Array(cipherBuf)),
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
  };
}

export async function decryptSecretValue(
  encryptedValue: string,
  ivB64: string,
  saltB64: string,
  passphrase: string
): Promise<string> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Enter your Vault passphrase to decrypt secrets.');
  }
  const salt = base64ToBytes(saltB64);
  const iv = base64ToBytes(ivB64);
  const cipherBytes = base64ToBytes(encryptedValue);
  const key = await deriveVaultAesKey(passphrase, salt);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    cipherBytes as BufferSource
  );
  return new TextDecoder().decode(plainBuf);
}

export async function listGaiaSecrets(uid: string): Promise<GaiaSecretRecord[]> {
  const colPath = `users/${uid}/gaia_secrets`;
  try {
    const q = query(collection(gaiaDb, colPath), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          envKey: String(data.envKey || 'ENV_VAR'),
          encryptedValue: String(data.encryptedValue || ''),
          iv: String(data.iv || ''),
          salt: String(data.salt || ''),
          maskedPreview: String(data.maskedPreview || '••••'),
          sha256Fingerprint: String(data.sha256Fingerprint || ''),
          sourceDriveId: typeof data.sourceDriveId === 'string' ? data.sourceDriveId : undefined,
          sourcePath: String(data.sourcePath || 'vault/manual'),
          rbacScope: VALID_SCOPES.has(data.rbacScope)
            ? (data.rbacScope as SecretRbacScope)
            : 'owner_admin',
          category: VALID_SECRET_CATEGORIES.has(data.category)
            ? (data.category as SecretCategory)
            : 'env_config',
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      })
      .sort((a, b) => a.envKey.localeCompare(b.envKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveGaiaSecret(
  uid: string,
  secret: Omit<GaiaSecretRecord, 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<GaiaSecretRecord> {
  const cleanKey = secret.envKey
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.-]/g, '_')
    .slice(0, 140);
  if (!cleanKey) {
    throw new Error('Environment variable key is required.');
  }

  const id = sanitizeFirestoreDocId(secret.id || `sec-${cleanKey.toLowerCase()}`, 'sec');
  const docPath = `users/${uid}/gaia_secrets/${id}`;
  const ref = doc(gaiaDb, docPath);

  const safeScope: SecretRbacScope = VALID_SCOPES.has(secret.rbacScope)
    ? secret.rbacScope
    : 'owner_admin';
  const safeCat: SecretCategory = VALID_SECRET_CATEGORIES.has(secret.category)
    ? secret.category
    : 'env_config';

  const cleanFields = {
    encryptedValue: secret.encryptedValue.slice(0, 16000),
    iv: secret.iv.slice(0, 64),
    salt: secret.salt.slice(0, 64),
    maskedPreview: secret.maskedPreview.slice(0, 64),
    sha256Fingerprint: secret.sha256Fingerprint.slice(0, 128),
    sourcePath: (secret.sourcePath.trim() || 'drive/.env').slice(0, 300),
    rbacScope: safeScope,
    category: safeCat,
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { ...cleanFields, updatedAt: serverTimestamp() });
    } else {
      const createPayload: Record<string, unknown> = {
        ownerId: uid,
        envKey: cleanKey,
        ...cleanFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (secret.sourceDriveId?.trim()) {
        createPayload.sourceDriveId = secret.sourceDriveId.trim().slice(0, 180);
      }
      await setDoc(ref, createPayload);
    }

    const nowIso = new Date().toISOString();
    return {
      ...secret,
      ...cleanFields,
      id,
      ownerId: uid,
      envKey: cleanKey,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function deleteGaiaSecret(uid: string, secretId: string): Promise<void> {
  const id = sanitizeFirestoreDocId(secretId, 'sec');
  const docPath = `users/${uid}/gaia_secrets/${id}`;
  try {
    await deleteDoc(doc(gaiaDb, docPath));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ── 6. Persistent Enclave Security Policy (/users/{uid}/gaia_enclave_policies/default) ──
export function createDefaultEnclavePolicy(uid: string): EnclavePolicyRecord {
  const now = new Date().toISOString();
  return {
    id: 'default',
    ownerId: uid,
    defaultRole: 'owner_admin',
    dlpMode: 'auto_redact',
    blockedPatterns: ['CONFIDENTIAL_ENCLAVE', 'INTERNAL_MASTER_SEED'],
    autoCleanupEnabled: true,
    cacheThresholdMb: 384,
    mountAccessLevel: 'read_write',
    createdAt: now,
    updatedAt: now,
  };
}

export async function loadEnclavePolicy(uid: string): Promise<EnclavePolicyRecord> {
  const docPath = `users/${uid}/gaia_enclave_policies/default`;
  try {
    const snap = await getDoc(doc(gaiaDb, docPath));
    if (!snap.exists()) {
      return createDefaultEnclavePolicy(uid);
    }
    const d = snap.data();
    return {
      id: snap.id,
      ownerId: uid,
      defaultRole: VALID_SCOPES.has(d.defaultRole) ? (d.defaultRole as SecretRbacScope) : 'owner_admin',
      dlpMode: (['enforce_block', 'auto_redact', 'audit_warn'].includes(d.dlpMode)
        ? d.dlpMode
        : 'auto_redact') as EnclavePolicyRecord['dlpMode'],
      blockedPatterns: Array.isArray(d.blockedPatterns)
        ? d.blockedPatterns.map(String).slice(0, 20)
        : [],
      autoCleanupEnabled: Boolean(d.autoCleanupEnabled ?? true),
      cacheThresholdMb: Math.max(32, Math.min(32768, Math.round(Number(d.cacheThresholdMb ?? 384)))),
      mountAccessLevel: (['read_write', 'read_only', 'isolated_sync'].includes(d.mountAccessLevel)
        ? d.mountAccessLevel
        : 'read_write') as EnclavePolicyRecord['mountAccessLevel'],
      createdAt: toIsoString(d.createdAt),
      updatedAt: toIsoString(d.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

export async function saveEnclavePolicy(
  uid: string,
  policy: Omit<EnclavePolicyRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<EnclavePolicyRecord> {
  const docPath = `users/${uid}/gaia_enclave_policies/default`;
  const ref = doc(gaiaDb, docPath);

  const cleanPatterns = (policy.blockedPatterns || [])
    .map((p) => p.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 20);

  const fields = {
    defaultRole: VALID_SCOPES.has(policy.defaultRole) ? policy.defaultRole : 'owner_admin',
    dlpMode: policy.dlpMode,
    blockedPatterns: cleanPatterns,
    autoCleanupEnabled: Boolean(policy.autoCleanupEnabled),
    cacheThresholdMb: Math.max(32, Math.min(32768, Math.round(Number(policy.cacheThresholdMb || 384)))),
    mountAccessLevel: policy.mountAccessLevel,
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
      id: 'default',
      ownerId: uid,
      ...fields,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

