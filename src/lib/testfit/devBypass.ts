/**
 * Dev-only way to open the test-fit map without a Firebase admin session.
 *
 * A production build constant-folds this to false:
 *   - import.meta.env.PROD is true
 *   - import.meta.env.DEV is false
 *   - import.meta.env.MODE is "production"
 * Setting VITE_TESTFIT_DEV_BYPASS on a production build does not turn it on.
 *
 * Local use (never commit .env.local):
 *   VITE_TESTFIT_DEV_BYPASS=1
 *   npm run dev
 *   open /app/test-fit?devBypass=1
 * The query flag is required so a normal visit still shows the sign-in gate.
 */

export function testFitDevBypassRequested(): boolean {
  if (import.meta.env.PROD) return false;
  if (import.meta.env.DEV !== true) return false;
  if (import.meta.env.MODE === 'production') return false;
  if (import.meta.env.VITE_TESTFIT_DEV_BYPASS !== '1') return false;
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('devBypass') === '1';
}
