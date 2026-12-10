import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

type Meta = { title: string; description: string; noindex?: boolean };

const EXACT: Record<string, Meta> = {
  '/': {
    title: 'The Physical Layer | The grid behind data centers',
    description: 'The physical constraints behind every data center: power, water, land. Explore the public grid map.',
  },
  '/article': {
    title: 'Research | The Physical Layer',
    description: 'Research on the physical constraints that shape where data centers can be built.',
  },
  '/reports': {
    title: 'Reports | The Physical Layer',
    description: 'Written research reports on power, water, land, and the other constraints on data center sites.',
  },
  '/methodology': {
    title: 'Methodology | The Physical Layer',
    description: 'How TPL screens sites for water and power: sources, checks, dates, and limits.',
  },
  '/pricing': {
    title: 'Pricing | The Physical Layer',
    description: 'Fixed-price water and power site screens, a free Front Range brief, and related research offers.',
  },
  '/corrections': {
    title: 'Corrections | The Physical Layer',
    description: 'How to report an error in TPL research and how corrections are logged.',
  },
  '/funding': {
    title: 'Funding and independence | The Physical Layer',
    description: 'How The Physical Layer is funded, and the policy against paid placements.',
  },
  '/about': {
    title: 'About | The Physical Layer',
    description: 'The Physical Layer is an independent publication on the physical constraints behind AI infrastructure.',
  },
  '/contact': {
    title: 'Contact | The Physical Layer',
    description: 'Contact The Physical Layer at Research@aiphysicallayer.net.',
  },
  '/waitlist': {
    title: 'Site Fit waitlist | The Physical Layer',
    description: 'Get notified when the Site Fit tool launches. Email only. No payment.',
  },
  '/privacy': {
    title: 'Privacy (draft) | The Physical Layer',
    description: 'Draft privacy note for review. Not legal advice.',
  },
  '/terms': {
    title: 'Terms (draft) | The Physical Layer',
    description: 'Draft terms for review. Not legal advice.',
  },
  '/subscribe': {
    title: 'Subscribe | The Physical Layer',
    description: 'Join the list for occasional research updates from The Physical Layer.',
  },
  '/get-access': {
    title: 'Get access | The Physical Layer',
    description: 'Access options for reading The Physical Layer research.',
  },
  '/enterprise-request': {
    title: 'Enterprise request | The Physical Layer',
    description: 'Request a conversation about organization-wide access to The Physical Layer.',
  },
  '/login': {
    title: 'Log in | The Physical Layer',
    description: 'Log in to The Physical Layer.',
  },
  '/signup': {
    title: 'Sign up | The Physical Layer',
    description: 'Create an account on The Physical Layer.',
  },
  '/ground-truth': {
    title: 'Ground Truth | The Physical Layer',
    description: 'Public context on proposed data centers for local officials, residents, and reporters.',
  },
  '/map': {
    title: 'US power grid map | The Physical Layer',
    description: 'Transmission lines, substations, and power plants across the United States, with voltage and fuel on one dark map.',
  },
  '/ground-truth/map': {
    title: 'Data center map | The Physical Layer',
    description: 'Proposed data centers plotted on the US grid, with nearby plants, lines, and water.',
  },
  '/ground-truth/water-stress': {
    title: 'Water stress map | The Physical Layer',
    description: 'Baseline water stress for North American basins, with data centers and hydro plants in the same view.',
  },
  '/failures': {
    title: 'Failure case studies | The Physical Layer',
    description: 'Case studies of data center projects that stalled on physical constraints.',
  },
  '/forecast': {
    title: 'Forecast | The Physical Layer',
    description: 'National outlooks on the constraints that slow data center construction.',
  },
  '/constraint-atlas': {
    title: 'Constraint atlas | The Physical Layer',
    description: 'A map of physical constraints across data center markets.',
  },
  '/buildout-tracker': {
    title: 'Buildout tracker | The Physical Layer',
    description: 'A quarterly record of announced data center capital, cooling, and policy events.',
  },
  '/intelligence': {
    title: 'Intelligence archive | The Physical Layer',
    description: 'Archive of The Physical Layer research.',
  },
  '/monitor': {
    title: 'Constraint monitor | The Physical Layer',
    description: 'Admin view of the quarterly constraint monitor.',
    noindex: true,
  },
  '/sitemap': {
    title: 'Site navigator | The Physical Layer',
    description: 'Internal list of site routes.',
    noindex: true,
  },
};

const PREFIXES: [string, Meta][] = [
  ['/admin', { title: 'Admin | The Physical Layer', description: 'Internal administration for The Physical Layer.', noindex: true }],
  ['/monitor', { title: 'Constraint monitor | The Physical Layer', description: 'Admin view of the quarterly constraint monitor.', noindex: true }],
  ['/markets', { title: 'Market outlook | The Physical Layer', description: 'Constraint outlook for a data center market.' }],
  ['/failures', { title: 'Failure case study | The Physical Layer', description: 'A case study of a data center project stalled by physical constraints.' }],
  ['/constraints', { title: 'Constraint outlook | The Physical Layer', description: 'National outlook for one physical constraint on data center sites.' }],
  ['/ground-truth', { title: 'Ground Truth | The Physical Layer', description: 'Public context on a proposed data center or local briefing.' }],
  ['/power', { title: 'Power constraint | The Physical Layer', description: 'How electric power constrains data center sites.' }],
  ['/water', { title: 'Water constraint | The Physical Layer', description: 'How water supply constrains data center sites.' }],
  ['/cooling', { title: 'Cooling constraint | The Physical Layer', description: 'How cooling constrains data center sites.' }],
  ['/land', { title: 'Land constraint | The Physical Layer', description: 'How land and zoning constrain data center sites.' }],
  ['/permitting', { title: 'Permitting constraint | The Physical Layer', description: 'How permitting constrains data center sites.' }],
  ['/labor', { title: 'Labor constraint | The Physical Layer', description: 'How construction labor constrains data center sites.' }],
  ['/supply-chain', { title: 'Supply chain constraint | The Physical Layer', description: 'How electrical equipment supply constrains data center sites.' }],
  ['/evidence', { title: 'Evidence | The Physical Layer', description: 'Sourced evidence behind a buildout-tracker sector.' }],
  ['/market-tracker', { title: 'Market tracker | The Physical Layer', description: 'Companies tied to the physical buildout of data centers.' }],
];

function metaFor(pathname: string): Meta {
  if (EXACT[pathname]) return EXACT[pathname];
  const prefix = PREFIXES.find(([path]) => pathname === path || pathname.startsWith(`${path}/`));
  if (prefix) return prefix[1];
  const name = pathname.split('/').filter(Boolean).pop()?.replace(/-/g, ' ') || 'Page';
  return {
    title: `${name} | The Physical Layer`,
    description: `The Physical Layer page at ${pathname}.`,
  };
}

function upsert(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function Seo() {
  const { pathname } = useLocation();

  useEffect(() => {
    const meta = metaFor(pathname);
    const origin = window.location.origin;
    const url = `${origin}${pathname}`;
    const image = `${origin}/tpl-seal.png`;
    document.title = meta.title;
    upsert('name', 'description', meta.description);
    upsert('name', 'robots', meta.noindex ? 'noindex, nofollow' : 'index, follow');
    upsert('property', 'og:type', 'website');
    upsert('property', 'og:site_name', 'The Physical Layer');
    upsert('property', 'og:title', meta.title);
    upsert('property', 'og:description', meta.description);
    upsert('property', 'og:url', url);
    upsert('property', 'og:image', image);
    upsert('name', 'twitter:card', 'summary_large_image');
    upsert('name', 'twitter:title', meta.title);
    upsert('name', 'twitter:description', meta.description);
    upsert('name', 'twitter:image', image);
  }, [pathname]);

  return null;
}
