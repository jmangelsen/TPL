/**
 * Firestore rules checks for waitlist, leads, and subscribers.
 * Exits 0 when the emulator or the rules-unit-testing package is not installed,
 * so `npm run build` does not depend on this script.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const firebaseBin = 'node_modules/.bin/firebase';

if (!process.argv.includes('--suite')) {
  let testing;
  try {
    testing = require.resolve('@firebase/rules-unit-testing');
  } catch {
    testing = null;
  }
  if (!testing || !existsSync(firebaseBin)) {
    console.log('Firestore rules test skipped: firebase emulator or @firebase/rules-unit-testing is not installed.');
    process.exit(0);
  }
  const run = spawnSync(firebaseBin, [
    'emulators:exec',
    '--only', 'firestore',
    '--project', 'demo-tpl-rules',
    'node scripts/test-firestore-rules.mjs --suite',
  ], { stdio: 'inherit' });
  process.exit(run.status ?? 1);
}

const { initializeTestEnvironment, assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, serverTimestamp } = await import('firebase/firestore');

const createdAt = new Date().toISOString();
const testEnv = await initializeTestEnvironment({
  projectId: 'demo-tpl-rules',
  firestore: { rules: readFileSync('firestore.rules', 'utf8') },
});

const anon = () => testEnv.unauthenticatedContext().firestore();
let failed = 0;

async function check(name, promise) {
  try {
    await promise;
    console.log('ok', name);
  } catch (error) {
    failed += 1;
    console.error('FAIL', name, error?.message || error);
  }
}

await testEnv.clearFirestore();

await check('waitlist create', assertSucceeds(setDoc(doc(anon(), 'waitlist', 'w1'), {
  email: 'reader@example.com',
  createdAt,
  source: '/waitlist',
})));

await check('waitlist rejects an extra field', assertFails(setDoc(doc(anon(), 'waitlist', 'w2'), {
  email: 'reader@example.com',
  createdAt,
  source: '/waitlist',
  tag: 'nope',
})));

await check('waitlist read is admin-only', assertFails(getDoc(doc(anon(), 'waitlist', 'w1'))));

await check('lead with only required fields', assertSucceeds(setDoc(doc(anon(), 'leads', 'min'), {
  email: 'ada@example.com',
  createdAt,
  source: '/enterprise-request',
})));

await check('lead matching the enterprise form', assertSucceeds(setDoc(doc(anon(), 'leads', 'full'), {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  company: 'Analytical Engines',
  role: 'Partner',
  region: 'UK',
  orgType: 'Other',
  orgTypeOther: '',
  seats: '1-5',
  interests: ['Water & cooling risk'],
  interestOther: '',
  useCase: 'Screen a site.',
  accessTypes: ['Web portal / dashboards'],
  tools: '',
  timeline: 'Exploratory / no fixed date',
  consultationWindow: '',
  urgency: 'Low',
  budget: '',
  decisionProcess: '',
  notes: '',
  consent: true,
  source: '/enterprise-request',
  createdAt,
})));

await check('lead rejects null name', assertFails(setDoc(doc(anon(), 'leads', 'null-name'), {
  email: 'ada@example.com',
  createdAt,
  source: '/enterprise-request',
  name: null,
})));

await check('lead rejects a ninth interest', assertFails(setDoc(doc(anon(), 'leads', 'long-list'), {
  email: 'ada@example.com',
  createdAt,
  source: '/enterprise-request',
  interests: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
})));

await check('lead accepts serverTimestamp', assertSucceeds(setDoc(doc(anon(), 'leads', 'stamp'), {
  email: 'ada@example.com',
  source: '/enterprise-request',
  createdAt: serverTimestamp(),
})));

await check('lead update is admin-only', assertFails(setDoc(doc(anon(), 'leads', 'full'), { notes: 'changed' }, { merge: true })));

await check('subscriber email and date', assertSucceeds(setDoc(doc(anon(), 'subscribers', 'brief@example.com'), {
  email: 'brief@example.com',
  date: createdAt,
})));

await check('pricing front-range brief', assertSucceeds(setDoc(doc(anon(), 'subscribers', 'pricing@example.com'), {
  email: 'pricing@example.com',
  date: createdAt,
  source: 'pricing',
  tag: 'front-range-brief',
})));

await check('subscriber rejects an unknown field', assertFails(setDoc(doc(anon(), 'subscribers', 'x@example.com'), {
  email: 'x@example.com',
  date: createdAt,
  notes: 'nope',
})));

await testEnv.cleanup();
if (failed) {
  console.error(`${failed} rules check(s) failed`);
  process.exit(1);
}
console.log('firestore rules checks passed');
