import Link from 'next/link';
import { countryOptions } from '@/lib/countries';
import { CompanyLogo } from '@/components/company-logo';
import { bulkApply } from '@/app/actions';
import { BulkBar, SelectAll } from '@/components/bulk-bar';
import { SavedViews } from '@/components/saved-views';
import { currentProfile, selectAll, serverClient } from '@/lib/supabase';
import { loadRottingRules } from '@/lib/settings';
import { normalizeViewQuery, type SavedView } from '@/lib/views';
import {
  ACTIVE_STAGES,
  COLD_AFTER_DAYS,
  STATUS_LABELS,
  STATUS_DOTS,
  STATUSES,
  canWrite,
  coldFilter,
  INTEREST_LABELS,
  INTERESTS,
  isCold,
  SIZE_LABELS,
  SIZES,
  sizeOf,
  locationSummary,
  primaryLocation,
  sinceLabel,
  type Interest,
  type Status,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;

type Search = {
  status?: string;
  type?: string;
  region?: string;
  country?: string;
  interest?: string;
  cap?: string;
  cold?: string;
  size?: string;
  archived?: string;
  q?: string;
  page?: string;
  deleted?: string;
  kept?: string;
};

/** Rebuild the querystring with one filter changed, always resetting to page 1. */
function withFilter(base: string, current: Search, key: keyof Search, value?: string) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(current)) {
    if (v && k !== 'page' && k !== key) params.set(k, v);
  }
  if (value) params.set(key, value);
  const qs = params.toString();
  return `${base}${qs ? `?${qs}` : ''}`;
}

/** Which organizations a list shows; each has its own tab and path. */
export type OrgKind = 'company' | 'investor' | 'nonprofit';
const KINDS: Record<OrgKind, { base: string; title: string; noun: string; categories: string[] }> = {
  company: { base: '/companies', title: 'Companies', noun: 'company', categories: ['company'] },
  investor: { base: '/investors', title: 'Investors', noun: 'investor', categories: ['investor'] },
  nonprofit: {
    base: '/nonprofits',
    title: 'Nonprofits and institutions',
    noun: 'organization',
    categories: ['nonprofit', 'university', 'government'],
  },
};

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<Search> }) {
  return OrgList({ searchParams, kind: 'company' });
}

export async function OrgList({ searchParams, kind }: { searchParams: Promise<Search>; kind: OrgKind }) {
  const { base, title, noun, categories } = KINDS[kind];
  // `deleted`/`kept` are a one-off notice from bulkDelete, not a filter, so they
  // are peeled off here — everything downstream builds links from `sp` and would
  // otherwise carry them along for the rest of the session.
  const { deleted, kept, ...sp } = await searchParams;
  const { status, type, size, region, country, interest, cap, cold, archived, q } = sp;
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1);

  const supabase = await serverClient();
  const rotting = await loadRottingRules();

  let query = supabase
    .from('companies')
    .select(
      // One literal, however long: supabase-js parses this string as a type, and
      // a concatenation is `string` to the compiler, which collapses every row
      // field to an error type.
      'id, name, website, logo_url, parent_id, industry, employees, status, interest, type, location_regions, location_cities, archived_at, last_touch_at, capabilities, contacts(count), company_locations(id, label, city, region, country, is_primary, sort)',
      { count: 'exact' },
    )
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  // Archived companies are off the working list unless asked for. Everything
  // else on this page — the counts, the facets, the cold list — follows from
  // this one clause, which is why it comes first.
  if (archived) query = query.not('archived_at', 'is', null);
  else query = query.is('archived_at', null);
  query = query.in('category', categories);

  // The cold list is a worklist, not a directory: order it by how long it has
  // been ignored, worst first, rather than by the directory's own ranking.
  if (cold) {
    // `isCold` says the same thing in TypeScript for the row rendering — both
    // sides come from `coldFilter`, so change one and change the other.
    query = query
      .or(coldFilter(rotting))
      .order('last_touch_at', { ascending: true, nullsFirst: true });
  } else if (size) {
    // Browsing by size reads biggest first.
    query = query
      .order('employees', { ascending: false, nullsFirst: false })
      .order('name', { ascending: true });
  } else {
    query = query.order('name', { ascending: true });
  }
  if (size === 'small') query = query.gt('employees', 0).lt('employees', 100);
  if (size === 'medium') query = query.gte('employees', 100).lt('employees', 1000);
  if (size === 'large') query = query.gte('employees', 1000);

  if (status && STATUSES.includes(status as Status)) query = query.eq('status', status);
  if (type) query = query.eq('type', type);
  // Any location there, not just the primary one — a company with a plant in
  // Bavaria belongs in the Bavaria list.
  if (region) query = query.contains('location_regions', [region]);
  if (country) query = query.contains('location_countries', [country]);
  if (interest && INTERESTS.includes(interest as Interest)) {
    query = query.contains('interest', [interest]);
  }
  // A GIN-indexed array containment: "every company tagged Robotics".
  if (cap) query = query.contains('capabilities', [cap]);
  // City is on the locations now, so the text box matches a company whose name
  // or specialty matches, or any of whose places is in a matching city.
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const { data: byCity } = await supabase
      .from('company_locations')
      .select('company_id')
      .ilike('city', like)
      .limit(2000);
    const cityIds = [...new Set((byCity ?? []).map((r) => r.company_id as string))];
    const clauses = [`name.ilike.${like}`, `industry.ilike.${like}`];
    if (cityIds.length) clauses.push(`id.in.(${cityIds.join(',')})`);
    query = query.or(clauses.join(','));
  }

  // Distinct values for the dropdowns. Cheap enough at this size, and it means
  // the filters always reflect whatever is actually in the database.
  const [
    { data: companies, count, error },
    { data: facets },
    { data: capRows },
    { data: views },
    me,
  ] = await Promise.all([
    query,
    // Distinct values, so every row has to be seen — a type that only appears
    // past row 1,000 would otherwise never make the dropdown.
    // Distinct values computed in the database (migration 027), not by
    // reading every row here.
    supabase.rpc('company_facets'),
    supabase.rpc('capability_counts'),
    supabase
      .from('saved_views')
      .select('id, name, path, query, shared, owner_id')
      .order('created_at'),
    currentProfile(),
  ]);

  const f = (facets ?? {}) as { types?: string[]; regions?: string[]; countries?: string[] };
  const types = f.types ?? [];
  const regions = f.regions ?? [];
  const countries = countryOptions(f.countries ?? []);
  const capabilities = ((capRows ?? []) as { tag: string }[]).map((r) => r.tag);

  const writable = canWrite(me);
  const total = count ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // Compared against each saved view's stored query, so both sides go through
  // the same normalisation and the active chip actually lights up.
  const currentQuery = normalizeViewQuery(
    new URLSearchParams(
      Object.entries(sp).filter((e): e is [string, string] => Boolean(e[1])),
    ).toString(),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-black/55">
            {total.toLocaleString()} match{total === 1 ? '' : 'es'}
          </p>
        </div>
        {writable && (
          <Link href="/companies/new" className="btn-primary">
            Add {noun}
          </Link>
        )}
      </div>

      <div className="card space-y-3 p-4">
        <div className="flex flex-wrap gap-2">
          <form className="flex gap-2">
            {Object.entries(sp).map(
              ([k, v]) =>
                v &&
                k !== 'q' &&
                k !== 'page' && <input key={k} type="hidden" name={k} value={v} />,
            )}
            <input
              name="q"
              defaultValue={q ?? ''}
              placeholder="Search name, city, specialty…"
              className="field w-64"
            />
            <button className="btn-ghost">Search</button>
          </form>

          <FilterSelect
            label="Type"
            value={type}
            options={types as string[]}
            current={sp}
            param="type"
          />
          <FilterSelect
            label="Country"
            value={country}
            options={countries as string[]}
            current={sp}
            param="country"
          />
          <FilterSelect
            label="State / province"
            plural="states / provinces"
            value={region}
            options={regions as string[]}
            current={sp}
            param="region"
          />
          {capabilities.length > 0 && (
            <FilterSelect
              label="Capability"
              value={cap}
              options={capabilities}
              current={sp}
              param="cap"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs font-medium text-black/40">Kind</span>
          <Pill href={withFilter(base, sp, 'interest')} active={!interest}>
            Any
          </Pill>
          {INTERESTS.map((i) => (
            <Pill key={i} href={withFilter(base, sp, 'interest', i)} active={interest === i}>
              {INTEREST_LABELS[i]}
            </Pill>
          ))}

          <span className="ml-4 mr-1 text-xs font-medium text-black/40">Size</span>
          <Pill href={withFilter(base, sp, 'size')} active={!size}>
            Any
          </Pill>
          {SIZES.map((z) => (
            <Pill key={z} href={withFilter(base, sp, 'size', z)} active={size === z}>
              {SIZE_LABELS[z]}
            </Pill>
          ))}

          <span className="ml-4 mr-1 text-xs font-medium text-black/40">Status</span>
          <Pill href={withFilter(base, sp, 'status')} active={!status}>
            Any
          </Pill>
          {STATUSES.map((s) => (
            <Pill key={s} href={withFilter(base, sp, 'status', s)} active={status === s}>
              {STATUS_LABELS[s]}
            </Pill>
          ))}

          <span className="ml-4 mr-1 text-xs font-medium text-black/40">Attention</span>
          <Pill href={withFilter(base, sp, 'cold', cold ? undefined : '1')} active={!!cold}>
            Going cold
          </Pill>
          <Pill href={withFilter(base, sp, 'archived', archived ? undefined : '1')} active={!!archived}>
            Archived
          </Pill>
        </div>

        {me && (
          <div className="border-t border-black/[0.07] pt-3">
            <SavedViews
              views={(views ?? []) as SavedView[]}
              path={base}
              currentQuery={currentQuery}
              myId={me.id}
              canSave={writable}
            />
          </div>
        )}
      </div>

      {deleted && (
        <p className="card border-black/10 px-4 py-2.5 text-sm">
          Deleted {deleted} compan{deleted === '1' ? 'y' : 'ies'}.
          {kept && (
            <span className="text-black/55">
              {' '}
              {kept} left alone — you can only delete companies you added, unless
              you are an admin.
            </span>
          )}
        </p>
      )}

      {error && <p className="text-sm text-danger">{error.message}</p>}

      <form id="bulk" action={bulkApply} className="space-y-3">
      <div className="card overflow-hidden">
        {companies && companies.length > 0 ? (
          <>
          {writable && (
            <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-2">
              <SelectAll formId="bulk" />
              <span className="text-xs text-black/35">
                tick companies to change status, archive or delete them in bulk
              </span>
            </div>
          )}
          <ul className="divide-y divide-black/[0.06]">
            {companies.map((c) => {
              const contactCount = (c.contacts as unknown as { count: number }[])?.[0]?.count ?? 0;
              return (
                <li key={c.id} className="flex items-center gap-3 pl-4 hover:bg-black/[0.02]">
                  {writable && (
                    <input
                      type="checkbox"
                      name="ids"
                      value={c.id}
                      aria-label={`Select ${c.name}`}
                      className="h-4 w-4 shrink-0 rounded border-black/25"
                    />
                  )}
                  <Link
                    href={`/companies/${c.id}`}
                    className="flex flex-1 items-center gap-4 py-3 pr-5"
                  >
                    <CompanyLogo company={c} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {c.parent_id && <span className="mr-1 text-black/35" title="Part of a company family">↳</span>}
                        {c.name}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-black/50">
                        {[
                          c.type,
                          c.employees ? `${sizeOf(c.employees as number)} · ${(c.employees as number).toLocaleString()} people` : null,
                          locationSummary(primaryLocation(c.company_locations)),
                          (c.company_locations ?? []).length > 1
                            ? `${(c.company_locations ?? []).length} locations`
                            : null,
                          c.industry,
                          // The first few tags: enough to say what they do.
                          ((c.capabilities as string[] | null) ?? []).slice(0, 3).join(', ') || null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>

                    {contactCount > 0 && (
                      <span className="hidden shrink-0 text-xs text-black/40 sm:block">
                        {contactCount} contact{contactCount === 1 ? '' : 's'}
                      </span>
                    )}

                    <span
                      title="Last logged activity"
                      className={`hidden w-20 shrink-0 text-right text-xs sm:block ${
                        isCold(c.status as Status, c.last_touch_at as string | null, rotting)
                          ? 'font-medium text-warn'
                          : 'text-black/35'
                      }`}
                    >
                      {sinceLabel(c.last_touch_at as string | null)}
                    </span>

                    <span className="flex w-[116px] shrink-0 items-center gap-1.5">
                      <span
                        aria-hidden
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOTS[c.status as Status]}`}
                      />
                      <span className="truncate text-xs text-black/55">
                        {STATUS_LABELS[c.status as Status]}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          </>
        ) : (
          <div className="px-5 py-10 text-center text-sm text-black/45">
            Nothing matches.{' '}
            <Link href={base} className="underline">
              Clear filters
            </Link>{' '}
            or{' '}
            <Link href="/import" className="underline">
              import a CSV
            </Link>
            .
          </div>
        )}
      </div>

      {writable && (
        <BulkBar
          formId="bulk"
          isAdmin={me?.role === 'admin'}
          archived={!!archived}
        />
      )}
      </form>

      {lastPage > 1 && (
        <div className="flex items-center justify-between text-sm">
          <PageLink base={base} sp={sp} page={page - 1} disabled={page <= 1}>
            ← Previous
          </PageLink>
          <span className="text-black/45">
            Page {page} of {lastPage}
          </span>
          <PageLink base={base} sp={sp} page={page + 1} disabled={page >= lastPage}>
            Next →
          </PageLink>
        </div>
      )}
    </div>
  );
}

function Pill({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
        active ? 'bg-ink text-white' : 'bg-black/[0.05] text-black/60 hover:bg-black/10'
      }`}
    >
      {children}
    </Link>
  );
}

/** A plain GET form, so filtering works without any client-side JavaScript. */
function FilterSelect({
  label,
  plural,
  value,
  options,
  current,
  param,
}: {
  label: string;
  plural?: string;
  value?: string;
  options: string[];
  current: Search;
  param: keyof Search;
}) {
  if (options.length === 0) return null;

  return (
    <form className="flex">
      {Object.entries(current).map(
        ([k, v]) =>
          v &&
          k !== param &&
          k !== 'page' && <input key={k} type="hidden" name={k} value={v} />,
      )}
      <select
        name={param}
        defaultValue={value ?? ''}
        aria-label={label}
        className="field w-48 rounded-r-none"
      >
        <option value="">All {plural ?? `${label.toLowerCase()}s`}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <button className="btn-ghost rounded-l-none border-l-0">Go</button>
    </form>
  );
}

function PageLink({
  base,
  sp,
  page,
  disabled,
  children,
}: {
  base: string;
  sp: Search;
  page: number;
  disabled: boolean;
  children: React.ReactNode;
}) {
  if (disabled) return <span className="text-black/25">{children}</span>;

  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (v && k !== 'page') params.set(k, v);
  params.set('page', String(page));

  return (
    <Link href={`${base}?${params}`} className="btn-ghost">
      {children}
    </Link>
  );
}
