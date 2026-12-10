/**
 * Client-side admin check by email. The admin list is configured with the build-time env var
 * VITE_ADMIN_EMAILS (comma-separated). With it unset, no email is treated as an admin here and the
 * app falls back to the Firestore users/{uid}.role == 'admin' check.
 * Note: VITE_ vars are bundled into the client, so only list addresses you are fine exposing.
 */
const ADMIN_EMAILS: string[] = String(import.meta.env.VITE_ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export const isAdminEmail = (email?: string | null) => {
  if (!email) return false;
  return ADMIN_EMAILS.includes(email.toLowerCase());
};
