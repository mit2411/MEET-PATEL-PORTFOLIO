import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function logOut() {
  return signOut(auth);
}

async function waitForAuthReadySafe(timeoutMs = 1500): Promise<void> {
  try {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // Ignore Firebase readiness errors in restricted iframes / domains
  }
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await waitForAuthReadySafe(2500);
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export async function optionalAuthFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  try {
    await waitForAuthReadySafe(1200);
    const user = auth.currentUser;
    if (user) {
      const token = await Promise.race([
        user.getIdToken(),
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500)),
      ]);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    }
  } catch {
    // Never block public submissions (payments, bookings, contact) if Firebase Auth fails or stalls
  }

  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export function getCurrentUser(): User | null {
  return auth.currentUser;
}

export function onAuthChanged(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

declare global {
  interface Window {
    PortfolioAuth: {
      signInWithGoogle: typeof signInWithGoogle;
      logOut: typeof logOut;
      authFetch: typeof authFetch;
      optionalAuthFetch: typeof optionalAuthFetch;
      getCurrentUser: typeof getCurrentUser;
      onAuthChanged: typeof onAuthChanged;
    };
  }
}

window.PortfolioAuth = {
  signInWithGoogle,
  logOut,
  authFetch,
  optionalAuthFetch,
  getCurrentUser,
  onAuthChanged,
};
