import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { signOut } from 'firebase/auth';
import { auth, signInWithGoogle } from '../../firebase';
import type { TestFitAccess } from '../../lib/testfit/access';

export function TestFitGate({ access }: { access: Exclude<TestFitAccess, { status: 'loading' } | { status: 'admin' }> }) {
  const [error, setError] = useState<string | null>(null);
  const pending = access.status === 'pending';

  const signIn = async () => {
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    }
  };

  return (
    <div className="tf-gate" data-testid="testfit-gate">
      <div className="tf-gate-card">
      <img src="/tpl-seal.png" alt="" />
      <p className="tf-kicker">The Physical Layer</p>
      <h1>{pending ? 'Access pending' : 'Sign in to open test fit'}</h1>
      {pending ? (
        <>
          <p>Signed in as {access.email}. This account is not an admin yet, so the test-fit map stays closed.</p>
          <p className="tf-hint">Access is granted with a Firestore user role of admin, an admins document for the email, or the admin email list.</p>
          <button type="button" onClick={() => signOut(auth)}>Sign out</button>
        </>
      ) : (
        <>
          <p>The data-center test fit is a separate, authenticated map. It is not part of the public site.</p>
          <button type="button" onClick={signIn}>Sign in with Google</button>
          <Link to="/login">Use email instead</Link>
          {error && <p className="tf-hint">{error}</p>}
        </>
      )}
      </div>
    </div>
  );
}
