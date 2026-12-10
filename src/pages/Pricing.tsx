import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

const CONTACT = 'Research@aiphysicallayer.net';

function mail(subject: string) {
  return `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}`;
}

const ctaClass = 'inline-flex items-center justify-center px-5 py-3 border border-white/20 text-[10px] font-bold uppercase tracking-[0.2em] text-white hover:bg-white hover:text-black transition-colors';

export function Pricing() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');

  useEffect(() => {
    const previous = document.title;
    document.title = 'Front Range Water & Power Site Screens | Pricing | The Physical Layer';
    return () => {
      document.title = previous;
    };
  }, []);

  const requestBrief = async (event: FormEvent) => {
    event.preventDefault();
    setStatus('loading');
    try {
      const response = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, source: 'pricing', tag: 'front-range-brief' }),
      });
      if (!response.ok) throw new Error('request failed');
      setStatus('success');
      setEmail('');
    } catch {
      setStatus('error');
    }
  };

  return (
    <article className="min-h-screen bg-[#0f1a24] text-slate-300 pt-28 pb-24 px-6">
      <div className="max-w-3xl mx-auto">
        <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-[#3b82f6] mb-4">Pricing</p>
        <h1 className="text-4xl md:text-5xl font-bold text-white tracking-tight mb-6">Know the water and power picture before you commit to a site.</h1>
        <p className="text-lg leading-relaxed mb-8">
          Fixed-scope, fixed-price reads on water and power for Front Range sites. Every figure is dated and sourced, and the method is published. Start free with our Front Range brief.
        </p>
        <div className="flex flex-wrap gap-3 mb-4">
          <a className={ctaClass} href={mail('Site screen request')}>Request a site screen</a>
          <a className={ctaClass} href="#free-brief">Get the free brief</a>
        </div>
        <p className="text-sm text-slate-400 mb-2">Privacy: we use your email only to send the brief and occasional TPL updates. Unsubscribe anytime.</p>
        <p className="text-sm text-slate-400 mb-12">Independent research from The Physical Layer. Not engineering, legal, utility or investment advice.</p>

        <section className="mb-16">
          <h2 className="text-2xl font-bold text-white mb-4">Offer ladder at a glance</h2>
          <div className="overflow-x-auto border border-white/10">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-widest text-slate-400">
                  <th className="p-3 border-b border-white/10">Offer</th>
                  <th className="p-3 border-b border-white/10">Price</th>
                  <th className="p-3 border-b border-white/10">Credit</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['Front Range Data Center Water and Power Brief', 'Free', 'n/a'],
                  ['Parcel Pre-Screen', '$495 per parcel', 'Credited in full toward a Site Screen on the same parcel, if booked within 30 days'],
                  ['Front Range Water + Power Site Screen', '$2,500 per site · 3 sites for $6,000', 'n/a'],
                  ['Market Brief (other markets)', '$149 each', 'n/a'],
                  ['Written Q&A + Memo', '$250', 'Credited toward any Site Screen booked within 30 days'],
                  ['County Brief', 'Free, for municipal officials only', 'n/a'],
                ].map(([offer, price, credit]) => (
                  <tr key={offer}>
                    <td className="p-3 border-b border-white/5 align-top text-white">{offer}</td>
                    <td className="p-3 border-b border-white/5 align-top">{price}</td>
                    <td className="p-3 border-b border-white/5 align-top">{credit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-sm">No discounts of any kind. Payment is arranged by email. Checkout is not available on this page.</p>
        </section>

        <section className="mb-16 border-t border-white/10 pt-10">
          <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-[#3b82f6] mb-3">Featured offer</p>
          <h2 className="text-2xl font-bold text-white mb-2">Front Range Water + Power Site Screen</h2>
          <p className="text-xl text-white mb-4">$2,500 per site · 3 sites for $6,000</p>
          <p className="leading-relaxed mb-6">A fixed-scope written read on one candidate site along Colorado&apos;s Front Range. It covers what the public record says about power and water at that location, how the local rules apply, and which questions are still open.</p>
          <h3 className="text-white font-bold mb-2">Who it&apos;s for</h3>
          <ul className="list-disc pl-5 space-y-2 mb-6">
            <li>Data center and industrial developers comparing candidate sites</li>
            <li>Site selectors preparing a shortlist</li>
            <li>Land brokers and land owners putting a site in front of buyers</li>
            <li>Smaller data center and industrial buyers who need a documented screen before spending on studies</li>
          </ul>
          <h3 className="text-white font-bold mb-2">What&apos;s delivered</h3>
          <ul className="list-disc pl-5 space-y-2 mb-6">
            <li><strong className="text-white">Serving utility and power proximity:</strong> which electric utility serves the site, and its proximity to transmission and substations, mapped from public grid data, plus the serving utility&apos;s published planning documents.</li>
            <li><strong className="text-white">Water source and rights context:</strong> the likely water provider or source, and public context on water rights in the area, with sources.</li>
            <li><strong className="text-white">Local cooling rules:</strong> the municipal and county rules that affect cooling-water design and use.</li>
            <li><strong className="text-white">Basin co-users:</strong> the other major users and facilities that draw on the same basin.</li>
            <li><strong className="text-white">Open questions:</strong> the items the public record can&apos;t settle, and who to ask (utility, water provider, county).</li>
          </ul>
          <p className="mb-2"><strong className="text-white">Format.</strong> Written report (PDF), with maps or figures where they help and a sourcing appendix that gives the as-of date for every data point.</p>
          <p className="mb-4"><strong className="text-white">Turnaround.</strong> About 5 business days.</p>
          <h3 className="text-white font-bold mb-2">What it doesn&apos;t cover</h3>
          <ul className="list-disc pl-5 space-y-2 mb-6">
            <li>Engineering water-supply studies, water-rights legal opinions or title work</li>
            <li>Utility will-serve letters, utility capacity studies, or any commitment of capacity</li>
            <li>Zoning, entitlement or permitting advice</li>
            <li>Investment advice or a valuation of the site</li>
            <li>A guarantee of power availability, water supply, approvals or returns</li>
          </ul>
          <h3 className="text-white font-bold mb-2">Credits toward a Site Screen</h3>
          <ul className="list-disc pl-5 space-y-2 mb-6">
            <li>If you bought a Parcel Pre-Screen for the same parcel, its $495 is credited in full toward a Site Screen on that parcel booked within 30 days.</li>
            <li>If you bought a Written Q&amp;A + Memo, its $250 is credited toward any Site Screen booked within 30 days.</li>
          </ul>
          <a className={ctaClass} href={mail('Site screen request')}>Request a site screen</a>
          <p className="text-sm text-slate-400 mt-3">Send the site location (address, parcel ID or coordinates) and your intended use. We&apos;ll confirm scope and send payment instructions. Questions: <a className="text-white underline" href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
        </section>

        <section className="mb-16 border-t border-white/10 pt-10">
          <h2 className="text-2xl font-bold text-white mb-2">Parcel Pre-Screen, $495 per parcel</h2>
          <p className="leading-relaxed mb-4">One page. A first water-and-power read on one parcel. Credited in full toward a Site Screen on the same parcel within 30 days.</p>
          <h3 className="text-white font-bold mb-2">Who it&apos;s for</h3>
          <ul className="list-disc pl-5 space-y-2 mb-4">
            <li>Land owners and brokers marketing larger parcels</li>
            <li>Buyers triaging parcels before paying for a full Site Screen</li>
          </ul>
          <h3 className="text-white font-bold mb-2">What&apos;s delivered</h3>
          <ul className="list-disc pl-5 space-y-2 mb-4">
            <li>One-page summary with a read on water and power: Advance / Investigate further / Likely constrained, labeled as TPL analysis.</li>
            <li>The serving electric utility and proximity to transmission and substations</li>
            <li>The likely water provider or source, plus any local cooling rule that applies</li>
            <li>The top open questions, with sources and as-of dates</li>
          </ul>
          <p className="mb-4"><strong className="text-white">Format.</strong> 1-page PDF. It doesn&apos;t include basin co-users or water-rights context. Those are Site Screen items. It also excludes everything the Site Screen excludes.</p>
          <p className="mb-6"><strong className="text-white">Credit.</strong> The $495 is credited in full toward a Site Screen on the same parcel, if the Site Screen is booked within 30 days of the pre-screen.</p>
          <a className={ctaClass} href={mail('Parcel pre-screen request')}>Request a parcel pre-screen</a>
        </section>

        <section id="free-brief" className="mb-16 border-t border-white/10 pt-10">
          <h2 className="text-2xl font-bold text-white mb-2">Free sample: Front Range Data Center Water and Power Brief</h2>
          <p className="leading-relaxed mb-4">A sourced read on water and power constraints for data centers along Colorado&apos;s Front Range. Free. For anyone weighing Front Range sites who wants to see how TPL works before buying.</p>
          <p className="mb-2">Market-level context on local cooling-water rules, water supply and providers, serving utilities and proximity to transmission and substations, with a sourcing appendix and as-of dates.</p>
          <p className="mb-6"><strong className="text-white">Format.</strong> PDF, 5–8 pages. Email signup required.</p>
          {status === 'success' ? (
            <p className="text-white">Email received. We&apos;ll use it to send the free brief and occasional TPL updates.</p>
          ) : (
            <form onSubmit={requestBrief} className="flex flex-col sm:flex-row gap-2 max-w-lg">
              <label className="sr-only" htmlFor="brief-email">Email</label>
              <input
                id="brief-email"
                type="email"
                name="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Enter your email"
                aria-label="Email"
                className="flex-1 min-h-11 px-4 py-3 bg-[#1a2633] border border-white/20 text-white focus:outline-none focus:border-white"
              />
              <button type="submit" disabled={status === 'loading'} className={`${ctaClass} disabled:opacity-50`}>
                {status === 'loading' ? <Loader2 size={14} className="animate-spin" /> : 'Get the free brief'}
              </button>
            </form>
          )}
          {status === 'error' && <p className="text-sm text-red-300 mt-3">We couldn&apos;t save that email. Write to {CONTACT} and we&apos;ll send the brief.</p>}
          <p className="text-sm text-slate-400 mt-3">Privacy: we use your email only to send the brief and occasional TPL updates. Unsubscribe anytime.</p>
        </section>

        <section className="mb-16 border-t border-white/10 pt-10">
          <h2 className="text-2xl font-bold text-white mb-2">Market Brief (other markets), $149 each</h2>
          <p className="leading-relaxed mb-4">A sourced read on water and power constraints in one data center market outside the Front Range. For investors, analysts, consultants, and developers comparing markets before choosing sites.</p>
          <ul className="list-disc pl-5 space-y-2 mb-4">
            <li>The market&apos;s power constraints: transmission, substations and the serving utilities, as the public record describes them</li>
            <li>Water constraints: basin stress, municipal policy and cooling rules</li>
            <li>Other constraints that bear on siting (permitting, land), where sourced</li>
            <li>A sourcing appendix with as-of dates</li>
          </ul>
          <p className="mb-6">PDF. It doesn&apos;t cover site-level analysis, and it isn&apos;t investment advice.</p>
          <a className={ctaClass} href={mail('Market brief request')}>Get a market brief</a>
        </section>

        <section className="mb-16 border-t border-white/10 pt-10">
          <h2 className="text-2xl font-bold text-white mb-2">Written Q&amp;A + Memo, $250</h2>
          <p className="leading-relaxed mb-4">Send your questions in writing. Get a written memo with answers. Credited toward any Site Screen. For anyone who has read a TPL brief or screen and has specific questions about a site, market or rule.</p>
          <ol className="list-decimal pl-5 space-y-2 mb-4">
            <li>You send your questions in writing, by email.</li>
            <li>TPL replies with a written memo answering them, with sources and as-of dates where figures are cited.</li>
          </ol>
          <p className="mb-2">Written questions in, written memo out (PDF). There is no live conversation.</p>
          <p className="mb-6">The $250 is credited toward any Site Screen booked within 30 days. Research answers, not engineering, legal, utility or investment advice.</p>
          <a className={ctaClass} href={mail('Written Q&A request')}>Send your questions</a>
        </section>

        <section className="mb-16 border-t border-white/10 pt-10">
          <h2 className="text-2xl font-bold text-white mb-2">County Brief: free for municipal officials</h2>
          <p className="leading-relaxed mb-4">A Ground Truth brief on a proposed data center facility, for county and city staff, commissioners, councils and commissions.</p>
          <ol className="list-decimal pl-5 space-y-2 mb-4">
            <li><strong className="text-white">Constraint snapshot:</strong> water basin stress, grid context and ratepayer exposure for the requesting county</li>
            <li><strong className="text-white">Comparable agreements:</strong> the closest precedent community agreements, what was won and what was conceded</li>
            <li><strong className="text-white">Itemized baseline demands by category:</strong> water usage, power, taxes, jobs, noise and clawback triggers</li>
            <li><strong className="text-white">Operator counterparty profile:</strong> the operator&apos;s public track record at comparable sites</li>
            <li><strong className="text-white">Red flags:</strong> state preemption issues, NDA language to watch for, and environmental justice considerations</li>
          </ol>
          <p className="mb-6">PDF. The Ground Truth page says delivery is within 5 business days of request. It is not legal advice, negotiation representation, or advocacy on a party&apos;s behalf.</p>
          <a className={ctaClass} href={mail('County brief request')}>Request a county brief</a>
        </section>

        <section className="mb-16 border-t border-white/10 pt-10">
          <h2 className="text-2xl font-bold text-white mb-4">Which one do I need?</h2>
          <div className="overflow-x-auto border border-white/10">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-widest text-slate-400">
                  <th className="p-3 border-b border-white/10">If you...</th>
                  <th className="p-3 border-b border-white/10">Start with</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['Want to see how TPL works before paying anything', 'Free Front Range brief'],
                  ['Are marketing or weighing a larger Front Range parcel and want a quick first read', 'Parcel Pre-Screen: $495, credited in full toward a Site Screen on the same parcel within 30 days'],
                  ['Have one candidate Front Range site and need a documented water-and-power read', 'Front Range Site Screen: $2,500 (3 for $6,000 if you are comparing sites)'],
                  ['Want to understand another data center market, not a specific site', 'Market Brief: $149'],
                  ['Have read a brief and have specific questions you want answered in writing', 'Written Q&A + Memo: $250, credited toward any Site Screen within 30 days'],
                  ['Are a municipal official facing a proposed facility in your county or city', 'County Brief: free'],
                ].map(([when, start]) => (
                  <tr key={when}>
                    <td className="p-3 border-b border-white/5 align-top">{when}</td>
                    <td className="p-3 border-b border-white/5 align-top text-white">{start}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4">Not sure? Get the free brief above, or email <a className="text-white underline" href={`mailto:${CONTACT}`}>{CONTACT}</a>.</p>
        </section>

        <section className="mb-16 border-t border-white/10 pt-10">
          <h2 className="text-2xl font-bold text-white mb-4">How we work</h2>
          <ul className="list-disc pl-5 space-y-2">
            <li><strong className="text-white">Dated sources.</strong> Every figure carries its source and as-of date.</li>
            <li><strong className="text-white">Published method.</strong> See <Link to="/methodology" className="text-white underline">Methodology</Link>.</li>
            <li><strong className="text-white">Corrections.</strong> Errors are logged and dated. See <Link to="/corrections" className="text-white underline">Corrections</Link>.</li>
            <li><strong className="text-white">Independent.</strong> TPL is funded by client fees and takes no paid placements. See <Link to="/funding" className="text-white underline">Funding</Link>.</li>
          </ul>
        </section>

        <section className="mb-16 border-t border-white/10 pt-10 space-y-6">
          <h2 className="text-2xl font-bold text-white">FAQ</h2>
          {[
            ['What does a Front Range Site Screen include?', 'A written read on one site: the serving electric utility and proximity to transmission and substations, water source and rights context, local cooling rules, basin co-users, and open questions. Every data point is sourced and dated.'],
            ['How much does it cost?', '$2,500 per site, or 3 sites for $6,000. There are no discounts.'],
            ['Is the $495 Parcel Pre-Screen credited toward a Site Screen?', 'Yes. It is credited in full toward a Site Screen on the same parcel, if you book the Site Screen within 30 days of the pre-screen.'],
            ['Is the Written Q&A + Memo credited too?', 'Yes. The $250 is credited toward any Site Screen booked within 30 days. The credit is not tied to the same site.'],
            ['How does the Written Q&A + Memo work?', 'You send questions in writing, and TPL replies with a written memo. There is no live conversation.'],
            ['Is there a free sample?', 'Yes. The Front Range Data Center Water and Power Brief is free with an email signup. It shows the sources, dates and method TPL uses.'],
            ['How much are briefs for other markets?', '$149 each.'],
            ['Is the County Brief free?', 'It is free for municipal officials only.'],
            ['How long does a Site Screen take?', 'About 5 business days.'],
            ['Where does TPL get its data?', 'From public sources: grid and utility data, municipal and state records, legislation and public reporting. The methodology page lists the sources and how they are checked.'],
            ['How current is the data?', 'Each figure shows its as-of date. TPL\'s Constraint Monitor is updated quarterly.'],
            ['Is a Site Screen a utility commitment or an engineering study?', 'No. A screen summarizes what the public record shows and flags what it does not. It does not replace a utility study, a will-serve letter, an engineering water-supply study or legal review.'],
            ['Does TPL guarantee power availability, water supply or approvals?', 'No. We report what sourced public records show as of a stated date, and we list the open questions.'],
            ['How do I contact TPL?', `Email ${CONTACT}.`],
            ['Who is behind TPL?', 'TPL is an independent research publication. We publish under the TPL name. You can judge the work by the method, the sources and the free sample.'],
          ].map(([question, answer]) => (
            <div key={question}>
              <h3 className="text-white font-bold mb-2">{question}</h3>
              <p className="leading-relaxed">{answer}</p>
            </div>
          ))}
        </section>

        <p className="text-sm text-slate-400 border-t border-white/10 pt-8">
          The Physical Layer provides independent research based on public sources. It is not engineering, legal, utility-commitment or investment advice. Figures are dated as of the source shown. TPL makes no representation about utility capacity, approvals or outcomes.
        </p>
      </div>
    </article>
  );
}
