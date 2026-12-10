import { useEffect } from 'react';

export function Terms() {
  useEffect(() => {
    const previous = document.title;
    document.title = 'Terms (draft) | The Physical Layer';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <article className="min-h-screen bg-[#0f1a24] text-slate-200 pt-28 pb-24 px-6">
      <div className="max-w-3xl mx-auto">
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-amber-200 mb-4">Draft — not legal advice</p>
        <h1 className="text-4xl font-bold text-white mb-6">Terms</h1>
        <p className="text-lg leading-relaxed mb-8">
          DRAFT - NOT LEGAL ADVICE. This page is a placeholder for the owner to review and replace. It is not a terms-of-use agreement.
        </p>
        <div className="space-y-4 leading-relaxed text-slate-300">
          <p>Research on this site is information from public sources and TPL's reading of those sources. It is not engineering, legal, utility, or investment advice, and it is not a promise of capacity, approval, or outcome.</p>
          <p>Paid research, if offered, is described on the pricing page. This draft does not set payment terms, liability limits, or a governing law.</p>
          <p>Replace this page with reviewed text before asking anyone to accept it.</p>
        </div>
      </div>
    </article>
  );
}
