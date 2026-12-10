/** Fields /api/subscribe persists. Extra body keys are dropped so they cannot fail the rules. */
const TEXT_KEYS = ['source', 'tag', 'region', 'firstName', 'county'] as const;

export function subscriberFields(body: Record<string, unknown> | null | undefined) {
  const source = body ?? {};
  const data: Record<string, unknown> = {
    email: source.email,
    date: new Date().toISOString(),
  };
  for (const key of TEXT_KEYS) {
    const value = source[key];
    if (typeof value === 'string') data[key] = value;
  }
  if (typeof source.promotional_consent === 'boolean') data.promotional_consent = source.promotional_consent;
  return data;
}
