import React, { useLayoutEffect } from 'react';
import { useTestFitAccess } from '../lib/testfit/access';
import { TestFitGate } from '../components/testfit/TestFitGate';
import { TestFitWorkspace } from '../components/testfit/TestFitWorkspace';
import '../components/testfit/testfit.css';

function useNoIndex() {
  useLayoutEffect(() => {
    const robots = document.head.querySelector('meta[name="robots"]');
    const previous = robots?.getAttribute('content') ?? null;
    let created: HTMLMetaElement | null = null;
    if (robots) robots.setAttribute('content', 'noindex, nofollow');
    else {
      created = document.createElement('meta');
      created.name = 'robots';
      created.content = 'noindex, nofollow';
      document.head.appendChild(created);
    }
    const previousTitle = document.title;
    document.title = 'Test fit | The Physical Layer';
    return () => {
      if (robots && previous != null) robots.setAttribute('content', previous);
      created?.remove();
      document.title = previousTitle;
    };
  }, []);
}

export default function TestFitPage() {
  useNoIndex();
  const access = useTestFitAccess();

  if (access.status === 'loading') {
    return <div className="tf-gate"><p>Checking access…</p></div>;
  }
  if (access.status !== 'admin') return <TestFitGate access={access} />;
  return <TestFitWorkspace email={access.email} via={access.via} />;
}
