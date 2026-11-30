'use server';

import { selectAll, serverClient } from '@/lib/supabase';
import { AREAS, inArea, regionValues, type Area } from '@/lib/regions';
import type { WebLink, WebNode } from '@/components/company-web';

/**
 * The company web loads one neighbourhood at a time — the company or firm in
 * the middle, up to RING1 of its links, and a few of each of theirs — instead
 * of the whole table. With tens of thousands of links (a big accelerator alone
 * backs thousands of companies) shipping everything to the browser is what
 * made the page eat memory.
 */
const RING1 = 30;
const RING2 = 6;

type Rel = { source_id: string; target_id: string; kind: string; round: string | null };

export type Neighbourhood = {
  focus: string;
  nodes: WebNode[];
  links: WebLink[];
  /** All of the focus's links, of which at most RING1 are drawn. */
  total: number;
};

async function localIds(area: Area) {
  const supabase = await serverClient();
  const { data } = await selectAll<{ company_id: string; city: string | null; region: string | null }>((lo, hi) =>
    supabase
      .from('company_locations')
      .select('company_id, city, region')
      .in('region', regionValues(area))
      .order('id')
      .range(lo, hi),
  );
  return new Set(data.filter((l) => inArea(area, l)).map((l) => l.company_id));
}

export async function neighbourhood(focus: string, area: Area | null): Promise<Neighbourhood> {
  const supabase = await serverClient();
  const local = area && area in AREAS ? await localIds(area) : null;
  // A link counts in an area when the company being backed is there.
  const keep = (r: Rel) => !local || local.has(r.target_id) || local.has(r.source_id);

  const { data: mine, count } = await supabase
    .from('company_relations')
    .select('source_id, target_id, kind, round', { count: 'exact' })
    .or(`source_id.eq.${focus},target_id.eq.${focus}`)
    .limit(local ? 2000 : RING1 * 4);
  const first = ((mine ?? []) as Rel[]).filter(keep);
  const other = (r: Rel, id: string) => (r.source_id === id ? r.target_id : r.source_id);
  const ring1 = [...new Set(first.map((r) => other(r, focus)))].slice(0, RING1);

  const second = await Promise.all(
    ring1.map(async (id) => {
      const { data } = await supabase
        .from('company_relations')
        .select('source_id, target_id, kind, round')
        .or(`source_id.eq.${id},target_id.eq.${id}`)
        .neq('source_id', focus)
        .neq('target_id', focus)
        .limit(local ? 200 : RING2 * 2);
      return ((data ?? []) as Rel[]).filter(keep).slice(0, RING2);
    }),
  );

  const rels = [...first.filter((r) => ring1.includes(other(r, focus))), ...second.flat()];
  const ids = [...new Set([focus, ...rels.flatMap((r) => [r.source_id, r.target_id])])];
  const { data: companies } = await supabase
    .from('companies')
    .select('id, name, website, logo_url, category')
    .in('id', ids);

  const funders = new Set(rels.map((r) => r.source_id));
  const merged = new Map<string, WebLink>();
  for (const r of rels) {
    const k = `${r.source_id}|${r.target_id}|${r.kind}`;
    const e = merged.get(k) ?? { source: r.source_id, target: r.target_id, kind: r.kind, rounds: [] };
    if (r.round && !e.rounds.includes(r.round)) e.rounds.push(r.round);
    merged.set(k, e);
  }
  return {
    focus,
    total: local ? first.length : (count ?? first.length),
    links: [...merged.values()],
    nodes: (companies ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      website: c.website,
      logo_url: c.logo_url,
      investor: c.category === 'investor' || funders.has(c.id),
    })),
  };
}

/** Name search for the "center on" box; any organization, linked or not. */
export async function findOrg(q: string) {
  const term = q.trim().replace(/[%_,()]/g, ' ');
  if (term.length < 2) return [];
  const supabase = await serverClient();
  const { data } = await supabase
    .from('companies')
    .select('id, name, category')
    .ilike('name', `%${term}%`)
    .order('name')
    .limit(8);
  return data ?? [];
}

export type Thread = {
  kind: 'facility' | 'owner' | 'investor' | 'portfolio';
  companyId: string;
  name: string;
  place: string | null;
  lat: number;
  lon: number;
};

/**
 * Everything a company on the map is tied to that has a place on the map: its
 * other sites, its parent and subsidiaries, who owns it, who funds it and what
 * it funds. One located point per related organisation (its primary site), so
 * a click draws a handful of threads, not hundreds.
 */
export async function mapThreads(companyId: string, fromLocation: string): Promise<Thread[]> {
  const supabase = await serverClient();
  const [{ data: me }, { data: kids }, { data: rels }] = await Promise.all([
    supabase.from('companies').select('parent_id').eq('id', companyId).maybeSingle(),
    supabase.from('companies').select('id').eq('parent_id', companyId).limit(40),
    supabase
      .from('company_relations')
      .select('source_id, target_id, kind')
      .or(`source_id.eq.${companyId},target_id.eq.${companyId}`)
      .limit(120),
  ]);

  const kindOf = new Map<string, Thread['kind']>();
  if (me?.parent_id) kindOf.set(me.parent_id, 'owner');
  for (const k of kids ?? []) kindOf.set(k.id, 'facility');
  for (const r of rels ?? []) {
    if (r.target_id === companyId) kindOf.set(r.source_id, r.kind === 'investor' ? 'investor' : 'owner');
    else if (!kindOf.has(r.target_id)) kindOf.set(r.target_id, r.kind === 'investor' ? 'portfolio' : 'facility');
  }
  const others = [...kindOf.keys()].slice(0, 80);

  const { data: places } = await supabase
    .from('company_locations')
    .select('id, company_id, label, city, latitude, longitude, is_primary, companies!inner(name)')
    .in('company_id', [companyId, ...others])
    .not('latitude', 'is', null)
    .order('is_primary', { ascending: false })
    .limit(400);

  const out: Thread[] = [];
  const seen = new Set<string>();
  for (const p of (places ?? []) as unknown as {
    id: string;
    company_id: string;
    label: string | null;
    city: string | null;
    latitude: number;
    longitude: number;
    companies: { name: string };
  }[]) {
    const own = p.company_id === companyId;
    if (own ? p.id === fromLocation : seen.has(p.company_id)) continue;
    if (!own) seen.add(p.company_id);
    out.push({
      kind: own ? 'facility' : kindOf.get(p.company_id)!,
      companyId: p.company_id,
      name: p.companies.name,
      place: p.label ?? p.city,
      lat: p.latitude,
      lon: p.longitude,
    });
  }
  return out;
}
