import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../../firebase';
import { isAdminEmail } from '../adminUtils';
import { testFitDevBypassRequested } from './devBypass';

export type TestFitAccess =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'pending'; email: string }
  | { status: 'admin'; email: string; via: 'role' | 'admins-doc' | 'env' | 'dev-bypass' };

const DEV_ADMIN: TestFitAccess = { status: 'admin', email: 'dev-bypass', via: 'dev-bypass' };

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

/**
 * Client-side admin check. This hides the test-fit UI only.
 * Firestore users/{uid}.role == 'admin', an admins/{lowercase email} document,
 * or VITE_ADMIN_EMAILS. The dev bypass is compiled out of production builds.
 */
export async function resolveTestFitAccess(user: User | null): Promise<TestFitAccess> {
  if (!user) return { status: 'signed-out' };
  const email = (user.email || '').trim().toLowerCase();

  let roleAdmin = false;
  try {
    const snap = await withTimeout(getDoc(doc(db, 'users', user.uid)), 6000);
    roleAdmin = snap.exists() && snap.data()?.role === 'admin';
  } catch {
    roleAdmin = false;
  }
  if (roleAdmin) return { status: 'admin', email: email || user.uid, via: 'role' };

  if (email) {
    try {
      const snap = await withTimeout(getDoc(doc(db, 'admins', email)), 6000);
      if (snap.exists()) return { status: 'admin', email, via: 'admins-doc' };
    } catch {
      /* rules may deny this read; fall through */
    }
  }

  if (isAdminEmail(email)) return { status: 'admin', email, via: 'env' };
  return { status: 'pending', email: email || 'signed-in account' };
}

export function useTestFitAccess(): TestFitAccess {
  const [access, setAccess] = useState<TestFitAccess>(() => (
    testFitDevBypassRequested() ? DEV_ADMIN : { status: 'loading' }
  ));

  useEffect(() => {
    if (testFitDevBypassRequested()) {
      setAccess(DEV_ADMIN);
      return;
    }
    const unsub = onAuthStateChanged(
      auth,
      (user) => { resolveTestFitAccess(user).then(setAccess); },
      () => { setAccess({ status: 'signed-out' }); },
    );
    return unsub;
  }, []);

  return access;
}
