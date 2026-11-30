'use server';

import { revalidatePath } from 'next/cache';
import { currentProfile, selectAll, serverClient } from '@/lib/supabase';
import { domainOf, normaliseCompanyName } from '@/lib/dedupe';
import { inArea, regionValues, type Area } from '@/lib/regions';

/**
 * Who funds and owns a company, from two free public sources:
 *
 * - Wikidata: "investor" (P1951), "owned by" (P127) and "parent organization"
 *   (P749). Good for notable companies; thin for small startups. It also
 *   answers the reverse question — everything a firm has backed — which is how
 *   the web finds companies you do not have yet.
 * - SEC Form D: the notice a US startup files when it raises money. It names
 *   the amount and the executives and directors, not the investors, so it goes
 *   into notes as funding history rather than into the web.
 *
 * Crunchbase data comes in separately (its access is per person, not an API
 * key this server can hold) and lands in the same company_relations table.
 */

const WD_API = 'https://www.wikidata.org/w/api.php';
const WD_SPARQL = 'https://query.wikidata.org/sparql';
const WD_UA = 'SimpleCRM/1.0 (personal CRM; company research)';

// SEC refuses automated requests without a contact in the User-Agent, by
// policy. It is a setting so no address lives in the code.
const secAgent = () => process.env.SEC_USER_AGENT ?? '';

type Supabase = Awaited<ReturnType<typeof serverClient>>;

async function requireMember() {
  const profile = await currentProfile();
  if (!profile || profile.role === 'viewer') throw new Error('Members only.');
  return profile;
}

const tidy = (name: string) => normaliseCompanyName(name.replace(/\(.*?\)/g, ' ').split(/\s[-–]\s/)[0]);

async function wd<T>(params: Record<string, string>): Promise<T | null> {
  const r = await fetch(`${WD_API}?${new URLSearchParams({ ...params, format: 'json' })}`, {
    headers: { 'User-Agent': WD_UA },
    cache: 'no-store',
  }).catch(() => null);
  return r?.ok ? ((await r.json()) as T) : null;
}

async function sparql(query: string): Promise<Record<string, { value: string }>[]> {
  const r = await fetch(`${WD_SPARQL}?${new URLSearchParams({ query, format: 'json' })}`, {
    headers: { 'User-Agent': WD_UA, Accept: 'application/sparql-results+json' },
    cache: 'no-store',
  }).catch(() => null);
  if (!r?.ok) return [];
  const json = await r.json();
  return json?.results?.bindings ?? [];
}

type Claim = { mainsnak?: { datavalue?: { value?: { id?: string } | string } } };
type Entity = {
  labels?: { en?: { value: string } };
  aliases?: { en?: { value: string }[] };
  descriptions?: { en?: { value: string } };
  claims?: Record<string, Claim[]>;
};

const ids = (e: Entity, prop: string) =>
  (e.claims?.[prop] ?? [])
    .map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id)
    .filter((x): x is string => Boolean(x));

/** The Wikidata item for a company, matched by website first, then exact name. */
async function wikidataItem(name: string, website: string | null): Promise<{ id: string; entity: Entity } | null> {
  const search = await wd<{ search: { id: string }[] }>({
    action: 'wbsearchentities',
    search: name.replace(/\(.*?\)/g, '').trim(),
    language: 'en',
    type: 'item',
    limit: '7',
  });
  const cands = (search?.search ?? []).map((s) => s.id);
  if (!cands.length) return null;
  const got = await wd<{ entities: Record<string, Entity> }>({
    action: 'wbgetentities',
    ids: cands.join('|'),
    props: 'labels|aliases|claims|descriptions',
    languages: 'en',
  });
  const domain = domainOf(website);
  const want = tidy(name);
  let byName: { id: string; entity: Entity } | null = null;
  for (const id of cands) {
    const e = got?.entities?.[id];
    if (!e) continue;
    const sites = (e.claims?.P856 ?? []).map((c) => String(c.mainsnak?.datavalue?.value ?? ''));
    if (domain && sites.some((s) => domainOf(s) === domain)) return { id, entity: e };
    const labels = [e.labels?.en?.value, ...(e.aliases?.en ?? []).map((a) => a.value)].filter(Boolean) as string[];
    const businessy = /compan|startup|manufactur|business|corporat|firm|enterprise|venture|fund|capital/i.test(
      e.descriptions?.en?.value ?? '',
    );
    if (!byName && businessy && labels.some((l) => tidy(l) === want)) byName = { id, entity: e };
  }
  return byName;
}

async function labelsOf(qids: string[]): Promise<Map<string, { name: string; site: string | null }>> {
  const out = new Map<string, { name: string; site: string | null }>();
  for (let i = 0; i < qids.length; i += 50) {
    const got = await wd<{ entities: Record<string, Entity> }>({
      action: 'wbgetentities',
      ids: qids.slice(i, i + 50).join('|'),
      props: 'labels|claims',
      languages: 'en',
    });
    for (const [id, e] of Object.entries(got?.entities ?? {})) {
      const name = e.labels?.en?.value;
      if (name) out.set(id, { name, site: String(e.claims?.P856?.[0]?.mainsnak?.datavalue?.value ?? '') || null });
    }
  }
  return out;
}

/** Find a company by website or name, or add it. */
async function findOrCreate(
  supabase: Supabase,
  profileId: string,
  name: string,
  website: string | null,
  type: string | null,
  note: string,
): Promise<{ id: string; created: boolean } | null> {
  const domain = domainOf(website);
  if (domain) {
    const { data } = await supabase.from('companies').select('id').ilike('website', `%${domain}%`).limit(1);
    if (data?.[0]) return { id: data[0].id as string, created: false };
  }
  const { data: byName } = await supabase.from('companies').select('id').ilike('name', name).limit(1);
  if (byName?.[0]) return { id: byName[0].id as string, created: false };
  const { data, error } = await supabase
    .from('companies')
    .insert({ name, website: domain ? `https://${domain}` : null, type, status: 'prospect', interest: [], notes: note, created_by: profileId })
    .select('id')
    .single();
  return error ? null : { id: data.id as string, created: true };
}

async function link(
  supabase: Supabase,
  profileId: string,
  source: string,
  target: string,
  kind: 'investor' | 'owner',
  from: string,
  round?: { round?: string | null; date?: string | null; amount?: string | null },
) {
  if (source === target) return false;
  const { error } = await supabase.from('company_relations').insert({
    source_id: source,
    target_id: target,
    kind,
    round: round?.round ?? null,
    round_date: round?.date ?? null,
    amount: round?.amount ?? null,
    source: from,
    created_by: profileId,
  });
  return !error; // a duplicate is not an error worth reporting
}

// ------------------------------------------------------------------ SEC

type FormD = { filed: string; sold: string | null; people: string[] };

async function secFormDs(name: string): Promise<{ cik: string; entity: string; filings: FormD[] } | { error: string } | null> {
  const ua = secAgent();
  if (!ua) return { error: 'SEC lookups need SEC_USER_AGENT set in Vercel (a name and contact email, per SEC policy).' };
  const headers = { 'User-Agent': ua };
  const q = await fetch(`https://efts.sec.gov/LATEST/search-index?keysTyped=${encodeURIComponent(name)}`, { headers, cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const want = tidy(name);
  const hit = ((q?.hits?.hits ?? []) as { _id: string; _source: { entity: string } }[]).find(
    (h) => tidy(h._source.entity) === want,
  );
  if (!hit) return null;
  const cik = hit._id.padStart(10, '0');
  const subs = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, { headers, cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const recent = subs?.filings?.recent;
  if (!recent) return null;
  const filings: FormD[] = [];
  for (let i = 0; i < recent.form.length && filings.length < 5; i++) {
    if (recent.form[i] !== 'D') continue;
    const acc = String(recent.accessionNumber[i]).replace(/-/g, '');
    const xml = await fetch(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc}/primary_doc.xml`, { headers, cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''))
      .catch(() => '');
    const tag = (t: string) => xml.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1] ?? null;
    const people = [...xml.matchAll(/<relatedPersonName>[\s\S]*?<firstName>([^<]*)<\/firstName>[\s\S]*?<lastName>([^<]*)<\/lastName>/g)].map(
      (m) => `${m[1]} ${m[2]}`.trim(),
    );
    filings.push({ filed: recent.filingDate[i], sold: tag('totalAmountSold'), people });
  }
  return { cik, entity: hit._source.entity, filings };
}

// -------------------------------------------------------------- actions

export type FundingResult = { checked: number; wikidata: number; sec: number; created: number; links: number; error?: string };

/**
 * Look a few companies up in Wikidata and SEC Form D. Free, so the only limit
 * is politeness: callers send a handful at a time.
 */
export async function findFunding(companyIds: string[]): Promise<FundingResult> {
  const profile = await requireMember();
  const supabase = await serverClient();
  const out: FundingResult = { checked: 0, wikidata: 0, sec: 0, created: 0, links: 0 };
  const { data: rows } = await supabase
    .from('companies')
    .select('id, name, website, notes')
    .in('id', companyIds.slice(0, 8));

  for (const c of rows ?? []) {
    out.checked++;

    const item = await wikidataItem(c.name, c.website);
    if (item) {
      const investors = ids(item.entity, 'P1951');
      const owners = [...ids(item.entity, 'P127'), ...ids(item.entity, 'P749')];
      const names = await labelsOf([...investors, ...owners]);
      if (investors.length || owners.length) out.wikidata++;
      for (const q of investors) {
        const n = names.get(q);
        if (!n) continue;
        const f = await findOrCreate(supabase, profile.id, n.name, n.site, 'Investor / VC', 'Added from Wikidata funding data.');
        if (!f) continue;
        if (f.created) out.created++;
        if (await link(supabase, profile.id, f.id, c.id, 'investor', 'Wikidata')) out.links++;
      }
      for (const q of owners) {
        const n = names.get(q);
        if (!n) continue;
        const f = await findOrCreate(supabase, profile.id, n.name, n.site, null, 'Added from Wikidata ownership data.');
        if (!f) continue;
        if (f.created) out.created++;
        if (await link(supabase, profile.id, f.id, c.id, 'owner', 'Wikidata')) out.links++;
      }
    }

    const sec = await secFormDs(c.name);
    if (sec && 'error' in sec) out.error = sec.error;
    else if (sec?.filings.length && !(c.notes ?? '').includes('SEC Form D')) {
      out.sec++;
      const lines = sec.filings.map(
        (f) =>
          `- Filed ${f.filed}${f.sold ? `, $${Number(f.sold).toLocaleString('en-US')} sold` : ''}` +
          (f.people.length ? ` (people: ${f.people.slice(0, 6).join(', ')})` : ''),
      );
      const note = `SEC Form D filings for ${sec.entity} (CIK ${Number(sec.cik)}):\n${lines.join('\n')}`;
      await supabase.from('companies').update({ notes: [c.notes, note].filter(Boolean).join('\n\n') }).eq('id', c.id);
    }

    await supabase.from('companies').update({ enriched_at: new Date().toISOString() }).eq('id', c.id);
  }

  revalidatePath('/network');
  return out;
}

/** Companies in an area that have not been looked up yet, investors excluded. */
export async function notYetChecked(area: Area): Promise<string[]> {
  await requireMember();
  const supabase = await serverClient();
  const { data } = await selectAll<{ company_id: string; city: string | null; region: string | null }>((lo, hi) =>
    supabase.from('company_locations').select('company_id, city, region').in('region', regionValues(area)).order('id').range(lo, hi),
  );
  const local = [...new Set((data ?? []).filter((l) => inArea(area, l)).map((l) => l.company_id))];
  const todo: string[] = [];
  for (let i = 0; i < local.length; i += 300) {
    const { data: cs } = await supabase
      .from('companies')
      .select('id')
      .in('id', local.slice(i, i + 300))
      .is('enriched_at', null)
      // neq alone would drop the many rows with no type at all.
      .or('type.is.null,type.neq."Investor / VC"');
    todo.push(...(cs ?? []).map((c) => c.id as string));
  }
  return todo;
}

export type PortfolioCompany = { qid: string; name: string; website: string | null; city: string | null; known: boolean };

/**
 * Everything Wikidata says a firm has backed, with headquarters city: the
 * "find other companies" step. Marks the ones already in the CRM.
 */
export async function portfolioOf(investorId: string): Promise<{ companies: PortfolioCompany[]; error?: string }> {
  await requireMember();
  const supabase = await serverClient();
  const { data: firm } = await supabase.from('companies').select('name, website').eq('id', investorId).single();
  if (!firm) return { companies: [], error: 'No such company.' };
  const item = await wikidataItem(firm.name, firm.website);
  if (!item) return { companies: [], error: `${firm.name} is not on Wikidata.` };

  const rows = await sparql(`
    SELECT ?c ?cLabel ?site ?cityLabel WHERE {
      ?c wdt:P1951 wd:${item.id} .
      OPTIONAL { ?c wdt:P856 ?site . }
      OPTIONAL { ?c wdt:P159 ?city . }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    } LIMIT 300`);

  // Only rows that could be one of these portfolio companies (migration 027).
  const { data: existing } = await supabase.rpc('company_candidates', {
    p_stems: [...new Set(rows.map((r) => (domainOf(r.site?.value ?? '') ?? '').split('.')[0]).filter((x) => x.length >= 2))],
    p_names: [...new Set(rows.map((r) => (r.cLabel?.value ?? '').replace(/\(.*?\)/g, ' ').trim().toLowerCase()))],
  });
  const domains = new Set(((existing ?? []) as { name: string; website: string | null }[]).map((c) => domainOf(c.website)).filter(Boolean));
  const names = new Set(((existing ?? []) as { name: string; website: string | null }[]).map((c) => tidy(c.name)));

  const seen = new Map<string, PortfolioCompany>();
  for (const r of rows) {
    const qid = r.c.value.split('/').pop()!;
    if (seen.has(qid)) continue;
    const name = r.cLabel?.value ?? qid;
    const website = r.site?.value ?? null;
    seen.set(qid, {
      qid,
      name,
      website,
      city: r.cityLabel?.value ?? null,
      known: (website && domains.has(domainOf(website))) || names.has(tidy(name)),
    });
  }
  return { companies: [...seen.values()].sort((a, b) => Number(a.known) - Number(b.known) || a.name.localeCompare(b.name)) };
}

/** Add chosen portfolio companies, each linked to the firm that backs them. */
export async function addPortfolio(investorId: string, picks: { name: string; website: string | null; city: string | null }[]) {
  const profile = await requireMember();
  const supabase = await serverClient();
  let added = 0;
  for (const p of picks.slice(0, 100)) {
    const f = await findOrCreate(supabase, profile.id, p.name, p.website, null, 'Found through an investor\'s portfolio on Wikidata.');
    if (!f) continue;
    if (f.created) {
      added++;
      if (p.city) {
        await supabase.from('company_locations').insert({ company_id: f.id, city: p.city, is_primary: true, created_by: profile.id });
      }
    }
    await link(supabase, profile.id, investorId, f.id, 'investor', 'Wikidata');
  }
  revalidatePath('/network');
  return { added };
}
