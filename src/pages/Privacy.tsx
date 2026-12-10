import { useEffect } from 'react';

export function Privacy() {
  useEffect(() => {
    const previous = document.title;
    document.title = 'Privacy (draft) | The Physical Layer';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <article className="min-h-screen bg-[#0f1a24] text-slate-200 pt-28 pb-24 px-6">
      <div className="max-w-3xl mx-auto">
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-amber-200 mb-4">Draft — not legal advice</p>
        <h1 className="text-4xl font-bold text-white mb-6">Privacy</h1>
        <p className="text-lg leading-relaxed mb-8">
          DRAFT - NOT LEGAL ADVICE. This page is a placeholder for the owner to review and replace. It is not a privacy policy, and it does not describe a finished practice.
        </p>
        <div className="space-y-4 leading-relaxed text-slate-300">
          <p>The site may store an email address when someone joins the list, asks for a brief, or requests enterprise access. Those notes are for TPL to reply. They are not sold here.</p>
          <p>Sign-in, if used, is handled by the existing Firebase authentication. This draft does not set retention periods, cookie choices, or a request process for access or deletion.</p>
          <p>Replace this page with reviewed text before treating it as the site's privacy notice.</p>
        </div>
      </div>
    </article>
  );
}
