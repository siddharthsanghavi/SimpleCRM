'use server';

import { revalidatePath } from 'next/cache';
import { currentProfile, serverClient } from '@/lib/supabase';
import { domainOf, normaliseCompanyName } from '@/lib/dedupe';

/**
 * Hunter.io Discover: companies matching a set of filters.
 *
 * Discover is free on every Hunter plan, but the free plan returns at most 100
 * companies a call and cannot page, so "deeper" means narrower calls — one per
 * city, or per size band — rather than page 2. The key stays on the server as
 * HUNTER_API_KEY and never reaches the browser.
 */

const API = 'https://api.hunter.io/v2';

export type DiscoverFilters = {
  query?: string;
  city?: string;
  state?: string; // two-letter US state, e.g. GA
  country?: string; // ISO alpha-2, default US
  keywords?: string[];
  headcount?: string[];
  includeInstitutions?: boolean; // schools, government, nonprofits
};

export type DiscoveredCompany = {
  domain: string;
  name: string;
  emails: number;
  known: string | null; // the CRM company it matches, if any
};

export type DiscoverResult = {
  companies: DiscoveredCompany[];
  results: number; // Hunter's total match count, of which we see up to 100
  error?: string;
};

/**
 * What the CRM already has, keyed three ways. Site rows are named like
 * "Serta Simmons Bedding (Doraville)" or "Acuity Brands (Atlanta HQ)", and a
 * brand can sit on newellbrands.us here and newellbrands.com there, so names
 * lose their brackets and domains are also compared without the ending.
 */
async function crmIndex(
  supabase: Awaited<ReturnType<typeof serverClient>>,
  candidates: { name: string; domain: string }[],
) {
  // Only the rows that could match these candidates come back (migration 027),
  // instead of every company in the CRM.
  const { data } = await candidateRows(supabase, candidates);
  const byDomain = new Map<string, string>();
  const byStem = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const c of data ?? []) {
    const d = domainOf(c.website);
    if (d) {
      byDomain.set(d, c.name);
      const st = stem(d);
      if (st.length >= 5) byStem.set(st, c.name);
    }
    byName.set(tidy(c.name), c.name);
  }
  return (name: string, domain: string) => {
    const d = domainOf(domain) ?? '';
    return byDomain.get(d) ?? byStem.get(stem(d)) ?? byName.get(tidy(name)) ?? null;
  };
}

/** Rows that might be one of these companies: same domain stem or same bare name. */
async function candidateRows(
  supabase: Awaited<ReturnType<typeof serverClient>>,
  candidates: { name: string; domain?: string | null }[],
) {
  const stems = [...new Set(candidates.map((c) => stem(domainOf(c.domain ?? '') ?? '')).filter((s) => s.length >= 2))];
  const names = [...new Set(candidates.map((c) => c.name.replace(/\(.*?\)/g, ' ').trim().toLowerCase()))];
  const { data, error } = await supabase.rpc('company_candidates', { p_stems: stems, p_names: names });
  return { data: (data ?? []) as { name: string; website: string | null }[], error };
}

const tidy = (name: string) => normaliseCompanyName(name.replace(/\(.*?\)/g, ' ').split(/\s[-–]\s/)[0]);
const stem = (domain: string) => domain.split('.')[0];

function key() {
  return process.env.HUNTER_API_KEY ?? '';
}

async function requireMember() {
  const profile = await currentProfile();
  if (!profile || profile.role === 'viewer') throw new Error('Members only.');
  return profile;
}

export async function hunterUsage(): Promise<
  { plan: string; searches: number | null; resetDate: string | null } | { error: string }
> {
  await requireMember();
  if (!key()) return { error: 'Hunter is not set up: add HUNTER_API_KEY in Vercel.' };
  const r = await fetch(`${API}/account`, { headers: { 'X-API-KEY': key() }, cache: 'no-store' });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) return { error: json?.errors?.[0]?.details ?? `Hunter said ${r.status}.` };
  const d = json.data ?? {};
  return {
    plan: d.plan_name ?? 'unknown',
    searches: d.requests?.searches?.remaining ?? d.requests?.credits?.remaining ?? null,
    resetDate: d.reset_date ?? null,
  };
}

export async function discoverCompanies(filters: DiscoverFilters): Promise<DiscoverResult> {
  await requireMember();
  if (!key()) return { companies: [], results: 0, error: 'Hunter is not set up: add HUNTER_API_KEY in Vercel.' };

  const body: Record<string, unknown> = { limit: 100 };
  if (filters.query?.trim()) body.query = filters.query.trim();
  const place: Record<string, string> = { country: filters.country || 'US' };
  if (filters.state) place.state = filters.state;
  if (filters.city) place.city = filters.city;
  if (filters.city || filters.state || !body.query) body.headquarters_location = { include: [place] };
  const words = (filters.keywords ?? []).map((k) => k.trim()).filter(Boolean);
  if (words.length) body.keywords = { include: words, match: 'any' };
  if (filters.headcount?.length) body.headcount = filters.headcount;
  // Schools, agencies and charities have the most emails, so they crowd out
  // employers at the top of every unfiltered search.
  if (!filters.includeInstitutions) {
    body.company_type = {
      exclude: ['educational', 'educational institution', 'government agency', 'non profit'],
    };
  }

  const r = await fetch(`${API}/discover`, {
    method: 'POST',
    headers: { 'X-API-KEY': key(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) {
    return { companies: [], results: 0, error: json?.errors?.[0]?.details ?? `Hunter said ${r.status}.` };
  }

  const raw = (json.data ?? []) as { domain: string; organization: string | null }[];
  const known = await crmIndex(
    await serverClient(),
    raw.map((c) => ({ name: c.organization || c.domain, domain: c.domain })),
  );

  const companies = ((json.data ?? []) as { domain: string; organization: string | null; emails_count?: { total?: number } }[]).map(
    (c) => {
      const name = c.organization || c.domain;
      return {
        domain: c.domain,
        name,
        emails: c.emails_count?.total ?? 0,
        known: known(name, c.domain),
      };
    },
  );
  return { companies, results: json.meta?.results ?? companies.length };
}

/** Add chosen Discover results as prospects, skipping any already present. */
export async function addDiscovered(
  picks: { domain: string; name: string; city?: string; region?: string }[],
  label: string,
): Promise<{ added: number; error?: string }> {
  const profile = await requireMember();
  const supabase = await serverClient();
  if (!picks.length) return { added: 0 };

  const known = await crmIndex(supabase, picks);
  const fresh = picks.filter((p) => !known(p.name, p.domain));
  if (!fresh.length) return { added: 0 };

  const { data, error } = await supabase
    .from('companies')
    .insert(
      fresh.map((p) => ({
        name: p.name,
        website: `https://${p.domain}`,
        status: 'prospect',
        interest: ['networking'],
        notes: `Found with Hunter Discover (${label}).`,
        created_by: profile.id,
      })),
    )
    .select('id');
  if (error) return { added: 0, error: error.message };

  const places = (data ?? [])
    .map((row, i) => ({ company_id: row.id as string, city: fresh[i].city ?? null, region: fresh[i].region ?? null }))
    .filter((l) => l.city || l.region)
    .map((l) => ({ ...l, country: 'United States', is_primary: true, created_by: profile.id }));
  if (places.length) await supabase.from('company_locations').insert(places);

  revalidatePath('/companies');
  return { added: data?.length ?? 0 };
}
