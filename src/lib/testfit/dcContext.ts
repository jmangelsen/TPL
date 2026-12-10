import { buildDataCenterProfile, UNKNOWN, type ProfileFieldId } from '../dcProfile';

export interface DcProfileSnippet {
  title: string;
  power: string;
  status: string;
  sources: string;
  note: string;
}

function fieldText(profile: ReturnType<typeof buildDataCenterProfile>, id: ProfileFieldId): string {
  return profile.fields.find((field) => field.id === id)?.text || UNKNOWN;
}

/**
 * Nearby data-center context from the shared profile card.
 * Example pins and unsourced numbers come back as Unknown. This does not
 * infer a grid tie; that scan belongs to the profile card, not this list.
 */
export function dcProfileSnippet(props: Record<string, unknown> | null | undefined): DcProfileSnippet {
  const profile = buildDataCenterProfile(props || {});
  return {
    title: profile.title,
    power: fieldText(profile, 'power'),
    status: fieldText(profile, 'status'),
    sources: fieldText(profile, 'sources'),
    note: profile.note,
  };
}
