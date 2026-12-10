import { useEffect } from 'react';
import { Link } from 'react-router-dom';

const CONTACT = 'Research@aiphysicallayer.net';

export function Corrections() {
  useEffect(() => {
    const previous = document.title;
    document.title = 'Corrections Policy | The Physical Layer';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <article className="min-h-screen bg-[#0f1a24] text-slate-300 pt-28 pb-24 px-6">
      <div className="max-w-3xl mx-auto">
        <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-[#3b82f6] mb-4">Accuracy</p>
        <h1 className="text-4xl md:text-5xl font-bold text-white tracking-tight mb-6">Corrections policy</h1>
        <p className="text-lg leading-relaxed mb-12">
          TPL&apos;s value depends on accuracy. If we get something wrong, we want to know, and we want the record to show what changed.
        </p>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">How to report an error</h2>
          <p className="leading-relaxed mb-4">
            Email <a className="text-white underline" href={`mailto:${CONTACT}?subject=Correction`}>{CONTACT}</a> with the subject line &quot;Correction&quot;.
          </p>
          <p className="leading-relaxed mb-3">Please include:</p>
          <ul className="list-disc pl-5 space-y-2 mb-4">
            <li>The page, report or brief, and where in it the error appears</li>
            <li>What you believe is wrong</li>
            <li>What you believe is correct, with a source if you have one</li>
            <li>Your contact details, if you&apos;d like a reply</li>
          </ul>
          <p className="leading-relaxed">You don&apos;t need to be a client to report an error.</p>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">How we review</h2>
          <ol className="list-decimal pl-5 space-y-3">
            <li>We log the report with the date we received it.</li>
            <li>We check the claim against the original source and, where possible, a second source.</li>
            <li>We decide whether it&apos;s an error, a difference of interpretation, or correct as published.</li>
            <li>We reply to the reporter with the outcome.</li>
          </ol>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">How changes are made and logged</h2>
          <ul className="list-disc pl-5 space-y-3 mb-8">
            <li><strong className="text-white">Errors of fact</strong> (wrong figure, wrong date, misattributed source, outdated rule stated as current) are corrected in the document or page. A dated correction note is added at the point of the error or at the end of the document, saying what changed and when.</li>
            <li><strong className="text-white">Clarifications</strong> (correct but easy to misread) get a dated clarification note.</li>
            <li><strong className="text-white">Updates</strong> (the underlying fact changed after publication, for example a rule was amended) are labeled as updates, not corrections, with the new source and date.</li>
            <li><strong className="text-white">Delivered client reports:</strong> if a delivered screen or brief contains an error, we send the client a corrected version with a dated correction note.</li>
            <li>Original versions aren&apos;t silently overwritten. The correction log below records each change.</li>
          </ul>

          <h3 className="text-lg font-bold text-white mb-4">Correction log</h3>
          <div className="overflow-x-auto border border-white/10">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-widest text-slate-400">
                  <th className="p-3 border-b border-white/10">Date</th>
                  <th className="p-3 border-b border-white/10">Document / page</th>
                  <th className="p-3 border-b border-white/10">What was wrong</th>
                  <th className="p-3 border-b border-white/10">What it now says</th>
                  <th className="p-3 border-b border-white/10">Type</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="p-3 text-slate-400" colSpan={5}>No corrections logged yet.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="border-t border-white/10 pt-8">
          <h2 className="text-xs font-bold uppercase tracking-[0.25em] text-slate-400 mb-4">Related</h2>
          <ul className="space-y-2">
            <li><Link to="/methodology" className="text-white underline">Methodology</Link></li>
            <li><Link to="/funding" className="text-white underline">Funding and independence</Link></li>
          </ul>
        </section>
      </div>
    </article>
  );
}
