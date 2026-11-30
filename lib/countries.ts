/**
 * Country names as the CRM stores them: one spelling each, so filters never
 * show "US" beside "United States". The list feeds the country filters (so a
 * country can be picked before any company there exists) and the suggestions
 * on location inputs.
 */
export const COUNTRIES = [
  'United States', 'Canada', 'Mexico', 'Brazil', 'Argentina', 'Chile', 'Colombia',
  'United Kingdom', 'Ireland', 'Germany', 'France', 'Netherlands', 'Belgium', 'Luxembourg',
  'Switzerland', 'Austria', 'Italy', 'Spain', 'Portugal', 'Denmark', 'Sweden', 'Norway',
  'Finland', 'Iceland', 'Poland', 'Czechia', 'Slovakia', 'Hungary', 'Romania', 'Bulgaria',
  'Greece', 'Turkey', 'Ukraine', 'Estonia', 'Latvia', 'Lithuania', 'Slovenia', 'Croatia',
  'Serbia', 'Israel', 'United Arab Emirates', 'Saudi Arabia', 'Qatar', 'Egypt', 'Morocco',
  'Nigeria', 'Kenya', 'South Africa', 'India', 'Pakistan', 'Bangladesh', 'Sri Lanka',
  'China', 'Hong Kong', 'Taiwan', 'Japan', 'South Korea', 'Singapore', 'Malaysia',
  'Thailand', 'Vietnam', 'Indonesia', 'Philippines', 'Australia', 'New Zealand',
] as const;

const ALIASES: Record<string, string> = {
  us: 'United States', usa: 'United States', 'u.s.': 'United States', 'u.s.a.': 'United States',
  'united states of america': 'United States', america: 'United States',
  uk: 'United Kingdom', 'u.k.': 'United Kingdom', 'great britain': 'United Kingdom', britain: 'United Kingdom',
  england: 'United Kingdom', scotland: 'United Kingdom', wales: 'United Kingdom',
  prc: 'China', "people's republic of china": 'China', 'mainland china': 'China',
  'republic of korea': 'South Korea', korea: 'South Korea', rok: 'South Korea',
  'czech republic': 'Czechia', holland: 'Netherlands', 'the netherlands': 'Netherlands',
  uae: 'United Arab Emirates', deutschland: 'Germany', 'republic of china': 'Taiwan',
};

/** One spelling per country; unknown values pass through trimmed. */
export function normaliseCountry(value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  if (!v) return null;
  const k = v.toLowerCase();
  if (ALIASES[k]) return ALIASES[k];
  return COUNTRIES.find((c) => c.toLowerCase() === k) ?? v;
}

/** The fixed list plus anything else already in the data, sorted, with the US first. */
export function countryOptions(fromData: string[]) {
  const all = new Set<string>([...COUNTRIES, ...fromData.map((c) => normaliseCountry(c)!).filter(Boolean)]);
  return [...all].sort((a, b) => (a === 'United States' ? -1 : b === 'United States' ? 1 : a.localeCompare(b)));
}
