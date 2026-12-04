// Firebase Authentication (loaded lazily, only when the server enables accounts).
import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator, getAuth, GoogleAuthProvider, isSignInWithEmailLink, onAuthStateChanged, sendSignInLinkToEmail,
  signInWithEmailLink, signInWithPopup, signOut, type User,
} from 'firebase/auth';

// Public web config: these values identify the project, they are not secrets.
export const firebaseConfig = {
  apiKey: 'AIzaSyBXj2gO6JkMlXXws7YwG46Wbna_YnMsCTE',
  authDomain: (import.meta.env.VITE_AUTH_DOMAIN as string | undefined) || 'splitstl-app.firebaseapp.com',
  projectId: 'splitstl-app',
  appId: '1:1018918799426:web:470a54d8c7dc9625a845db',
  messagingSenderId: '1018918799426',
};

export const auth = getAuth(initializeApp(firebaseConfig));

// Tests: ?authEmulator=1 talks to the local Firebase Auth emulator (the production API rejects its tokens).
export const usingEmulator = new URLSearchParams(location.search).has('authEmulator');
if (usingEmulator) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });

const EMAIL_KEY = 'splitstl.emailForSignIn';

export type { User };

export function watchUser(cb: (u: User | null) => void) {
  return onAuthStateChanged(auth, cb);
}

export async function signInGoogle() {
  await signInWithPopup(auth, new GoogleAuthProvider());
}

/** Emails a one-click sign-in link that comes back to the editor. */
export async function sendEmailLink(email: string, page = '/app.html') {
  const url = new URL(page, location.origin);
  url.searchParams.set('finishSignIn', '1');
  if (usingEmulator) url.searchParams.set('authEmulator', '1');
  await sendSignInLinkToEmail(auth, email, { url: url.toString(), handleCodeInApp: true });
  try {
    localStorage.setItem(EMAIL_KEY, email);
  } catch {
    /* the user will be asked for the email again */
  }
}

export const isEmailLink = (href: string) => isSignInWithEmailLink(auth, href);

export function storedEmail(): string | null {
  try {
    return localStorage.getItem(EMAIL_KEY);
  } catch {
    return null;
  }
}

export async function finishEmailLink(email: string, href: string) {
  await signInWithEmailLink(auth, email, href);
  try {
    localStorage.removeItem(EMAIL_KEY);
  } catch {
    /* ignore */
  }
}

export const logout = () => signOut(auth);

export async function idToken(): Promise<string | null> {
  return auth.currentUser ? auth.currentUser.getIdToken() : null;
}
