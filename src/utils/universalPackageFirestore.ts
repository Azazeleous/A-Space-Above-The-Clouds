import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  gaiaDb,
  handleFirestoreError,
  OperationType,
  sanitizeFirestoreDocId,
} from './gaiaFirestore';
import {
  PackageConfigValues,
  PackageInstallStatus,
  PackageProjectType,
  slugifyPackageName,
  StructureRemapEntry,
  UniversalPackageManifest,
  UniversalTargetAdapter,
} from './universalPackageEngine';

const VALID_PROJECT_TYPES = new Set<PackageProjectType>([
  'web_static',
  'react_vite',
  'node_cli',
  'python_app',
  'config_pack',
  'universal_hybrid',
]);

const VALID_INSTALL_STATUSES = new Set<PackageInstallStatus>([
  'installed',
  'configured',
  'exported',
  'warning_redacted',
]);

const VALID_ADAPTERS = new Set<UniversalTargetAdapter>([
  'web_sandbox',
  'offline_html',
  'device_fs',
  'cli_bundle',
]);

function toIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function loadGaiaPackages(ownerId: string): Promise<UniversalPackageManifest[]> {
  if (!ownerId) return [];
  const colPath = `users/${ownerId}/gaia_packages`;
  try {
    const q = query(
      collection(gaiaDb, 'users', ownerId, 'gaia_packages'),
      where('ownerId', '==', ownerId),
      limit(50)
    );
    const snap = await getDocs(q);
    const list: UniversalPackageManifest[] = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      const detectedType: PackageProjectType = VALID_PROJECT_TYPES.has(d.detectedType)
        ? d.detectedType
        : 'universal_hybrid';
      const installStatus: PackageInstallStatus = VALID_INSTALL_STATUSES.has(d.installStatus)
        ? d.installStatus
        : 'installed';
      const targetAdapters: UniversalTargetAdapter[] = Array.isArray(d.targetAdapters)
        ? (d.targetAdapters.filter((a: unknown): a is UniversalTargetAdapter =>
            typeof a === 'string' && VALID_ADAPTERS.has(a as UniversalTargetAdapter)
          ) as UniversalTargetAdapter[])
        : ['web_sandbox', 'offline_html', 'device_fs', 'cli_bundle'];

      const fallbackConfig: PackageConfigValues = {
        name: String(d.name || 'Universal Package'),
        version: String(d.version || '1.0.0'),
        description: String(d.description || ''),
        entryPoint: String(d.entryPoint || 'index.html'),
        universalEntry: String(d.universalEntry || 'runtime/index.html'),
        runtimeTarget: detectedType,
        targetAdapters,
        envVars: {},
        scripts: {},
        dependencies: {},
      };
      const config = safeParseJson<PackageConfigValues>(d.configJson, fallbackConfig);
      const structureMap = safeParseJson<StructureRemapEntry[]>(d.structureMapJson, []);

      return {
        id: docSnap.id,
        ownerId: String(d.ownerId || ownerId),
        name: String(d.name || 'Universal Package'),
        slug: String(d.slug || slugifyPackageName(String(d.name || docSnap.id))),
        version: String(d.version || '1.0.0'),
        description: String(d.description || ''),
        detectedType,
        installStatus,
        entryPoint: String(d.entryPoint || 'index.html'),
        universalEntry: String(d.universalEntry || 'runtime/index.html'),
        targetAdapters,
        fileCount: typeof d.fileCount === 'number' ? d.fileCount : structureMap.length,
        totalBytes: typeof d.totalBytes === 'number' ? d.totalBytes : 0,
        redactionCount: typeof d.redactionCount === 'number' ? d.redactionCount : 0,
        sha256: String(d.sha256 || '0000000000000000'),
        config,
        structureMap,
        installLog: [`Synced from Firestore registry (${docSnap.id}).`],
        createdAt: toIso(d.createdAt),
        updatedAt: toIso(d.updatedAt),
      };
    });

    return list.sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : -1));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function saveGaiaPackage(
  ownerId: string,
  manifest: UniversalPackageManifest
): Promise<string> {
  const docId = sanitizeFirestoreDocId(manifest.id, 'pkg');
  const docPath = `users/${ownerId}/gaia_packages/${docId}`;
  const ref = doc(gaiaDb, 'users', ownerId, 'gaia_packages', docId);

  const detectedType: PackageProjectType = VALID_PROJECT_TYPES.has(manifest.detectedType)
    ? manifest.detectedType
    : 'universal_hybrid';
  const installStatus: PackageInstallStatus = VALID_INSTALL_STATUSES.has(manifest.installStatus)
    ? manifest.installStatus
    : 'installed';
  const targetAdapters = (manifest.targetAdapters || ['web_sandbox', 'device_fs'])
    .filter((a) => VALID_ADAPTERS.has(a))
    .slice(0, 8);

  const safeSlug = slugifyPackageName(manifest.slug || manifest.name).slice(0, 64);
  const safeSha = /^[a-fA-F0-9]{16,128}$/.test(manifest.sha256)
    ? manifest.sha256
    : '0000000000000000';

  const configJson = JSON.stringify(manifest.config || {}).slice(0, 31500);
  const structureMapJson = JSON.stringify((manifest.structureMap || []).slice(0, 60)).slice(0, 63500);

  const mutableFields = {
    name: (manifest.name || 'Universal Package').trim().slice(0, 120) || 'Universal Package',
    slug: safeSlug,
    version: (manifest.version || '1.0.0').trim().slice(0, 32) || '1.0.0',
    description: (manifest.description || '').trim().slice(0, 400),
    detectedType,
    installStatus,
    entryPoint: (manifest.entryPoint || 'index.html').trim().slice(0, 240) || 'index.html',
    universalEntry: (manifest.universalEntry || 'runtime/index.html').trim().slice(0, 240) || 'runtime/index.html',
    targetAdapters,
    fileCount: Math.max(0, Math.min(500, Math.floor(manifest.fileCount || 0))),
    totalBytes: Math.max(0, Math.min(50000000, Math.floor(manifest.totalBytes || 0))),
    redactionCount: Math.max(0, Math.min(10000, Math.floor(manifest.redactionCount || 0))),
    sha256: safeSha,
    configJson: configJson.length >= 2 ? configJson : '{}',
    structureMapJson: structureMapJson.length >= 2 ? structureMapJson : '[]',
    updatedAt: serverTimestamp(),
  };

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ownerId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
    return docId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteGaiaPackage(ownerId: string, packageId: string): Promise<void> {
  const docId = sanitizeFirestoreDocId(packageId, 'pkg');
  const docPath = `users/${ownerId}/gaia_packages/${docId}`;
  try {
    await deleteDoc(doc(gaiaDb, 'users', ownerId, 'gaia_packages', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
