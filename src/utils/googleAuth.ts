import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/presentations.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/forms.body.readonly',
  'https://www.googleapis.com/auth/forms.responses.readonly',
  'https://www.googleapis.com/auth/meetings.space.created',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.messages.readonly',
];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Explicitly persist the Firebase Google profile across browser and installed PWA reloads
// until the user clicks Sign Out. Raw Workspace OAuth access tokens remain strictly in-memory.
const persistenceReady = setPersistence(auth, browserLocalPersistence).catch(() => {
  // Fallback safely if browser blocks IndexedDB/localStorage in private iframe modes
});

function buildGoogleProvider(options?: {
  emailHint?: string | null;
  selectAccount?: boolean;
}): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {};
  if (options?.emailHint) {
    params.login_hint = options.emailHint;
  }
  if (options?.selectAccount) {
    params.prompt = 'select_account';
  }
  if (Object.keys(params).length > 0) {
    provider.setCustomParameters(params);
  }
  return provider;
}

export interface LinkedGoogleAccount {
  email: string;
  displayName: string;
  photoURL: string | null;
  uid: string;
  accessToken: string;
  connectedAt: string;
}

// Strict in-memory multi-account OAuth token cache (never persisted to localStorage/sessionStorage)
const linkedAccounts = new Map<string, LinkedGoogleAccount>();
let activeAccountEmail: string | null = null;
let cachedAccessToken: string | null = null;

type AccountsListener = (accounts: LinkedGoogleAccount[], activeEmail: string | null) => void;
const accountsListeners = new Set<AccountsListener>();

function notifyAccountsChanged() {
  const list = Array.from(linkedAccounts.values());
  for (const listener of accountsListeners) {
    listener(list, activeAccountEmail);
  }
}

export function subscribeLinkedAccounts(listener: AccountsListener): () => void {
  accountsListeners.add(listener);
  listener(Array.from(linkedAccounts.values()), activeAccountEmail);
  return () => {
    accountsListeners.delete(listener);
  };
}

export function getLinkedGoogleAccounts(): LinkedGoogleAccount[] {
  return Array.from(linkedAccounts.values());
}

export function getActiveGoogleAccount(): LinkedGoogleAccount | null {
  if (activeAccountEmail && linkedAccounts.has(activeAccountEmail)) {
    return linkedAccounts.get(activeAccountEmail) ?? null;
  }
  const first = linkedAccounts.values().next().value;
  return first ?? null;
}

export function switchActiveGoogleAccount(email: string): LinkedGoogleAccount | null {
  const target = linkedAccounts.get(email.toLowerCase());
  if (!target) return null;
  activeAccountEmail = target.email.toLowerCase();
  cachedAccessToken = target.accessToken;
  notifyAccountsChanged();
  return target;
}

export function removeLinkedGoogleAccount(email: string): void {
  const key = email.toLowerCase();
  linkedAccounts.delete(key);
  if (activeAccountEmail === key) {
    const next = linkedAccounts.values().next().value as LinkedGoogleAccount | undefined;
    activeAccountEmail = next ? next.email.toLowerCase() : null;
    cachedAccessToken = next ? next.accessToken : null;
  }
  notifyAccountsChanged();
}

export interface AuthStateUpdate {
  user: User | null;
  accessToken: string | null;
}

/**
 * Subscribe to persistent Google profile state.
 * Even when a browser/PWA reload clears in-memory Workspace OAuth access tokens,
 * the signed-in Google profile (`user`) stays persisted until explicit `logout()`.
 */
export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void,
  onProfileChange?: (state: AuthStateUpdate) => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (onProfileChange) {
        onProfileChange({ user, accessToken: cachedAccessToken });
      }
      if (cachedAccessToken && onAuthSuccess) {
        onAuthSuccess(user, cachedAccessToken);
      }
    } else {
      cachedAccessToken = null;
      activeAccountEmail = null;
      linkedAccounts.clear();
      notifyAccountsChanged();
      if (onProfileChange) {
        onProfileChange({ user: null, accessToken: null });
      }
      if (onAuthFailure) {
        onAuthFailure();
      }
    }
  });
};

export const googleSignIn = async (
  emailHint?: string | null,
  selectAccount = false
): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  await persistenceReady;
  const provider = buildGoogleProvider({ emailHint, selectAccount });
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Google Workspace access token was not returned by sign-in.');
  }

  const email = (result.user.email || result.user.uid).toLowerCase();
  const entry: LinkedGoogleAccount = {
    email: result.user.email || result.user.uid,
    displayName: result.user.displayName || result.user.email || 'Google Account',
    photoURL: result.user.photoURL,
    uid: result.user.uid,
    accessToken: credential.accessToken,
    connectedAt: new Date().toISOString(),
  };

  linkedAccounts.set(email, entry);
  activeAccountEmail = email;
  cachedAccessToken = credential.accessToken;
  notifyAccountsChanged();

  return { user: result.user, accessToken: cachedAccessToken };
};

/**
 * Links an additional Google account into the in-memory multi-account switcher
 * using Google's account picker (`prompt: 'select_account'`).
 */
export const addGoogleAccount = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  return googleSignIn(null, true);
};

/**
 * Re-authorizes the short-lived in-memory Google Workspace OAuth token after a reload
 * using the specified or persisted Google account's email as `login_hint`.
 */
export const reconnectDriveAccess = async (
  emailHint?: string | null
): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  const hint = emailHint ?? auth.currentUser?.email ?? undefined;
  return googleSignIn(hint, false);
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const getCurrentUser = (): User | null => {
  return auth.currentUser;
};

/**
 * Returns a fresh Firebase ID token for authenticating backend `/api/*` bridge routes.
 */
export const getFirebaseIdToken = async (forceRefresh = false): Promise<string | null> => {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
};

export const logout = async (): Promise<void> => {
  cachedAccessToken = null;
  activeAccountEmail = null;
  linkedAccounts.clear();
  notifyAccountsChanged();
  await auth.signOut();
};
