import { useEffect } from 'react';
import { Link } from 'react-router-dom';

const CONTACT = 'Research@aiphysicallayer.net';

export function Funding() {
  useEffect(() => {
    const previous = document.title;
    document.title = 'Funding & Independence | The Physical Layer';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <article className="min-h-screen bg-[#0f1a24] text-slate-300 pt-28 pb-24 px-6">
      <div className="max-w-3xl mx-auto">
        <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-[#3b82f6] mb-4">Independence</p>
        <h1 className="text-4xl md:text-5xl font-bold text-white tracking-tight mb-10">Funding and independence</h1>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">How TPL is funded</h2>
          <p className="leading-relaxed">
            The Physical Layer is funded by <strong className="text-white">client fees</strong> for research products: Site Screens, Parcel Pre-Screens, Market Briefs, and Written Q&amp;A + Memos. Our Front Range brief is free, and County Briefs are free for municipal officials.
          </p>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">Conflicts of interest</h2>
          <ul className="list-disc pl-5 space-y-3">
            <li><strong className="text-white">Client-specific research is separate from published research.</strong> A client&apos;s purchase doesn&apos;t change what TPL publishes on its public pages.</li>
            <li><strong className="text-white">We don&apos;t take payment for conclusions.</strong> Clients pay for scope and delivery, not for a particular finding. If the public record points to a constraint, we report it.</li>
            <li><strong className="text-white">Disclosure in client work.</strong> If TPL has a relationship with a party named in a client report (an operator, utility or developer), we disclose it in that report.</li>
          </ul>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">No paid placements</h2>
          <p className="leading-relaxed">
            TPL does not sell placement, ranking or favorable coverage in its research, maps or briefs.
          </p>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">Independence statement</h2>
          <p className="leading-relaxed">
            TPL is an independent research publication. We publish under the TPL name, and we ask readers and clients to judge our work by its sources, its dates and its published method.
          </p>
        </section>

        <section className="border-t border-white/10 pt-8">
          <h2 className="text-xs font-bold uppercase tracking-[0.25em] text-slate-400 mb-4">Related</h2>
          <ul className="space-y-2">
            <li><Link to="/methodology" className="text-white underline">Methodology</Link></li>
            <li><Link to="/corrections" className="text-white underline">Corrections</Link></li>
            <li><Link to="/pricing" className="text-white underline">Pricing</Link></li>
            <li>Contact: <a className="text-white underline" href={`mailto:${CONTACT}`}>{CONTACT}</a></li>
          </ul>
        </section>
      </div>
    </article>
  );
}
