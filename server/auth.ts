import type { NextFunction, Request, Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { config } from './config';

export interface AuthUser {
  uid: string;
  email?: string;
  name?: string;
  emailVerified?: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

function firebaseAuth() {
  // Verifying ID tokens only needs the project ID: Google's public keys are fetched and cached.
  if (!getApps().length) initializeApp({ projectId: config.firebaseProjectId });
  return getAuth();
}

/** Sets req.user when a valid Firebase ID token is sent. Never rejects on its own. */
export async function attachUser(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (config.authEnabled && header?.startsWith('Bearer ')) {
    try {
      const t = await firebaseAuth().verifyIdToken(header.slice(7));
      req.user = { uid: t.uid, email: t.email, name: t.name as string | undefined, emailVerified: t.email_verified === true };
    } catch {
      /* expired or invalid token: treated as signed out */
    }
  }
  next();
}
