import { useEffect } from 'react';
import { Link } from 'react-router-dom';

const CONTACT = 'Research@aiphysicallayer.net';

export function Methodology() {
  useEffect(() => {
    const previous = document.title;
    document.title = 'Methodology: How TPL Screens Sites for Water & Power | The Physical Layer';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <article className="min-h-screen bg-[#0f1a24] text-slate-300 pt-28 pb-24 px-6">
      <div className="max-w-3xl mx-auto">
        <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-[#3b82f6] mb-4">Methodology</p>
        <h1 className="text-4xl md:text-5xl font-bold text-white tracking-tight mb-6">How TPL researches water and power</h1>
        <p className="text-lg leading-relaxed text-slate-300 mb-12">
          TPL is an independent research publication on the physical constraints behind AI and data center infrastructure: power, water, land, permitting, cooling, supply chain and labor. This page explains where our site screens and briefs get their information, how we check it, how we date it, and what our work can and can&apos;t tell you.
        </p>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">1. What a screen is</h2>
          <p className="leading-relaxed mb-4">
            A <strong className="text-white">site screen</strong> is a fixed-scope written summary of what the public record shows about water and power at one location, as of stated dates. It pulls the relevant public sources into one document, applies the local rules to the site, and lists the questions the public record can&apos;t answer.
          </p>
          <p className="leading-relaxed mb-3">A screen is a research product. It is not:</p>
          <ul className="list-disc pl-5 space-y-2 mb-4">
            <li>an engineering water-supply or water-rights study</li>
            <li>a legal opinion on water rights, zoning or permitting</li>
            <li>a utility commitment, will-serve letter or utility capacity study</li>
            <li>investment advice, a valuation or a forecast of returns</li>
          </ul>
          <p className="leading-relaxed">We don&apos;t promise utility capacity, approvals or outcomes. Where the record is silent or conflicting, we say so.</p>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">2. Sources</h2>
          <p className="leading-relaxed mb-6">
            We use public sources and cite each one with its publisher and date. The categories below are the ones the screens and briefs draw on. Each delivered report names the specific vintage it used.
          </p>
          <div className="overflow-x-auto border border-white/10">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-widest text-slate-400">
                  <th className="p-3 border-b border-white/10">Topic</th>
                  <th className="p-3 border-b border-white/10">Source types</th>
                  <th className="p-3 border-b border-white/10">Examples</th>
                </tr>
              </thead>
              <tbody className="text-slate-300">
                <tr>
                  <td className="p-3 border-b border-white/5 align-top">Power: generation and grid</td>
                  <td className="p-3 border-b border-white/5 align-top">Public grid data; regional grid operator materials; federal energy outlooks</td>
                  <td className="p-3 border-b border-white/5 align-top">HIFLD grid layers used on TPL&apos;s infrastructure map: power plants, substations, transmission; regional grid operator materials; DOE/EIA outlooks</td>
                </tr>
                <tr>
                  <td className="p-3 border-b border-white/5 align-top">Power: proximity and utility planning</td>
                  <td className="p-3 border-b border-white/5 align-top">Mapped transmission lines and substations; the serving utility&apos;s published planning documents</td>
                  <td className="p-3 border-b border-white/5 align-top">Public grid data and the serving utility&apos;s published plans. Proximity is not a capacity commitment.</td>
                </tr>
                <tr>
                  <td className="p-3 border-b border-white/5 align-top">Water: basin stress</td>
                  <td className="p-3 border-b border-white/5 align-top">Water-stress data at basin level</td>
                  <td className="p-3 border-b border-white/5 align-top">WRI Aqueduct basin layer (HUC-6) used on TPL&apos;s water stress map</td>
                </tr>
                <tr>
                  <td className="p-3 border-b border-white/5 align-top">Water: providers and rights</td>
                  <td className="p-3 border-b border-white/5 align-top">Municipal water utility reports; state water-rights records</td>
                  <td className="p-3 border-b border-white/5 align-top">State water-resources records and local water-provider publications, named in each report</td>
                </tr>
                <tr>
                  <td className="p-3 border-b border-white/5 align-top">Local cooling rules</td>
                  <td className="p-3 border-b border-white/5 align-top">Municipal codes and ordinances; local reporting</td>
                  <td className="p-3 border-b border-white/5 align-top">The municipal code that applies to the site, cited with its date</td>
                </tr>
                <tr>
                  <td className="p-3 border-b border-white/5 align-top">State policy</td>
                  <td className="p-3 border-b border-white/5 align-top">Legislative records</td>
                  <td className="p-3 border-b border-white/5 align-top">Official legislative summaries, cited with the session and bill numbers</td>
                </tr>
                <tr>
                  <td className="p-3 border-b border-white/5 align-top">Facilities and agreements</td>
                  <td className="p-3 border-b border-white/5 align-top">Public filings, local government records, local reporting</td>
                  <td className="p-3 border-b border-white/5 align-top">TPL Ground Truth facility set and public community agreements</td>
                </tr>
                <tr>
                  <td className="p-3 align-top">Constraint context</td>
                  <td className="p-3 align-top">TPL Constraint Monitor (quarterly index)</td>
                  <td className="p-3 align-top"><Link to="/monitor/methodology" className="text-white underline">TPL Monitor Methodology</Link></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="leading-relaxed mt-4">
            Where a source is licensed rather than public, we name it and use it only within its license terms.
          </p>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">3. How we check</h2>
          <ol className="list-decimal pl-5 space-y-3">
            <li><strong className="text-white">Primary over secondary.</strong> We prefer the original document (utility report, municipal code, legislative summary, grid operator filing) over reporting about it. When we can only find secondary reporting, we label it that way.</li>
            <li><strong className="text-white">Two sources where it matters.</strong> Material claims about a rule, a capacity figure or a facility are checked against a second source when one exists. If they conflict, we show both and say which we weighted and why.</li>
            <li><strong className="text-white">Figure check before delivery.</strong> Each paid screen and the free sample brief are checked figure by figure before delivery.</li>
            <li><strong className="text-white">Separate reported facts from TPL analysis.</strong> Reported figures are cited. TPL&apos;s interpretation (for example, a pre-screen read of Advance / Investigate further / Likely constrained) is labeled as TPL analysis.</li>
          </ol>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">4. Data vintage and as-of dates</h2>
          <ul className="list-disc pl-5 space-y-3">
            <li>Every figure, map and table carries an <strong className="text-white">as-of date</strong>: the date of the source, or the date TPL accessed it if the source isn&apos;t dated.</li>
            <li>Each report shows a <strong className="text-white">report date</strong> on its cover and in its sourcing appendix.</li>
            <li>TPL&apos;s Constraint Monitor is <strong className="text-white">updated quarterly</strong>. Infrastructure moves in quarters and years, not minutes, and our labels reflect that.</li>
            <li>We don&apos;t describe any TPL data as current-moment. If a source is older than 12 months, we flag it in the appendix.</li>
          </ul>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">5. Limits</h2>
          <ul className="list-disc pl-5 space-y-3">
            <li><strong className="text-white">Public record only.</strong> We don&apos;t have access to private utility studies, confidential utility service agreements or non-public water-rights transactions.</li>
            <li><strong className="text-white">Local variation.</strong> Water and cooling rules are highly local. A region can look stable while one municipality is constrained, and the reverse.</li>
            <li><strong className="text-white">Lag.</strong> Grid operator and utility data can lag conditions by months. Proximity to transmission or a substation doesn&apos;t show whether capacity is available there.</li>
            <li><strong className="text-white">Basin vs. site.</strong> Basin-level stress data describes a watershed, not a tap. A site&apos;s actual supply depends on its provider, its rights and local infrastructure.</li>
            <li><strong className="text-white">Status changes.</strong> Rules, proposals and facility statuses change. A screen is accurate to its as-of dates, not beyond them.</li>
          </ul>
        </section>

        <section className="mb-12">
          <h2 className="text-2xl font-bold text-white mb-4">6. Corrections</h2>
          <p className="leading-relaxed">
            If you find an error in a TPL report or page, see our <Link to="/corrections" className="text-white underline">corrections policy</Link>. Corrections are logged and dated.
          </p>
        </section>

        <section className="border-t border-white/10 pt-8">
          <h2 className="text-xs font-bold uppercase tracking-[0.25em] text-slate-400 mb-4">Related</h2>
          <ul className="space-y-2">
            <li><Link to="/pricing" className="text-white underline">Pricing and offers</Link></li>
            <li><Link to="/monitor/methodology" className="text-white underline">TPL Constraint Monitor Methodology</Link></li>
            <li><Link to="/funding" className="text-white underline">Funding and independence</Link></li>
            <li><Link to="/request-brief" className="text-white underline">Free sample: Front Range Data Center Water and Power Brief</Link></li>
            <li>Contact: <a className="text-white underline" href={`mailto:${CONTACT}`}>{CONTACT}</a></li>
          </ul>
        </section>
      </div>
    </article>
  );
}
