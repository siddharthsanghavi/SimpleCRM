import Link from 'next/link';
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
  TIER_STYLES,
  TIERS,
  canWrite,
  coldFilter,
  displayName,
  isCold,
  locationSummary,
  money,
  primaryLocation,
  sinceLabel,
  type Status,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;

type Search = {
  status?: string;
  tier?: string;
  type?: string;
  region?: string;
  country?: string;
  cap?: string;
  owner?: string;
  cold?: string;
  archived?: string;
  q?: string;
  page?: string;
  deleted?: string;
  kept?: string;
};

/** Rebuild the querystring with one filter changed, always resetting to page 1. */
function withFilter(current: Search, key: keyof Search, value?: string) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(current)) {
    if (v && k !== 'page' && k !== key) params.set(k, v);
  }
  if (value) params.set(key, value);
  const qs = params.toString();
  return `/companies${qs ? `?${qs}` : ''}`;
}

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  // `deleted`/`kept` are a one-off notice from bulkDelete, not a filter, so they
  // are peeled off here — everything downstream builds links from `sp` and would
  // otherwise carry them along for the rest of the session.
  const { deleted, kept, ...sp } = await searchParams;
  const { status, tier, type, region, country, cap, owner, cold, archived, q } = sp;
  const page = Math.max(1, Number.parseInt(sp.page ?? '1', 10) || 1);

  const supabase = await serverClient();
  const rotting = await loadRottingRules();

  let query = supabase
    .from('companies')
    .select(
      // One literal, however long: supabase-js parses this string as a type, and
      // a concatenation is `string` to the compiler, which collapses every row
      // field to an error type.
      'id, name, website, industry, status, interest, type, tier, location_regions, location_cities, owner_id, amount, close_date, archived_at, last_touch_at, capabilities, contacts(count), company_locations(id, label, city, region, country, is_primary, sort), profiles!companies_owner_id_fkey(full_name, email)',
      { count: 'exact' },
    )
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  // Archived companies are off the working list unless asked for. Everything
  // else on this page — the counts, the facets, the cold list — follows from
  // this one clause, which is why it comes first.
  if (archived) query = query.not('archived_at', 'is', null);
  else query = query.is('archived_at', null);

  // The cold list is a worklist, not a directory: order it by how long it has
  // been ignored, worst first, rather than by the directory's own ranking.
  if (cold) {
    // `isCold` says the same thing in TypeScript for the row rendering — both
    // sides come from `coldFilter`, so change one and change the other.
    query = query
      .or(coldFilter(rotting))
      .order('last_touch_at', { ascending: true, nullsFirst: true });
  } else {
    // Tier 1 first, then Tier 2, and so on — the directory's own ranking is the
    // most useful default order for deciding who to call.
    query = query.order('tier_rank', { ascending: true }).order('name', { ascending: true });
  }

  if (status && STATUSES.includes(status as Status)) query = query.eq('status', status);
  if (tier) query = query.eq('tier', tier);
  if (type) query = query.eq('type', type);
  // Any location in that region, not just the primary one — a company with a
  // plant in the Northwest belongs in the Northwest list.
  if (region) query = query.contains('location_regions', [region]);
  if (country) query = query.contains('location_countries', [country]);
  // A GIN-indexed array containment: "every company tagged Robotics".
  if (cap) query = query.contains('capabilities', [cap]);
  // "none" is a real filter — the unassigned pile is the one people work from.
  if (owner === 'none') query = query.is('owner_id', null);
  else if (owner) query = query.eq('owner_id', owner);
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
    { data: regionRows },
    { data: countryRows },
    { data: capRows },
    { data: members },
    { data: views },
    me,
  ] = await Promise.all([
    query,
    // Distinct values, so every row has to be seen — a type that only appears
    // past row 1,000 would otherwise never make the dropdown.
    selectAll<{ type: string | null }>((lo, hi) =>
      supabase.from('companies').select('type').order('id').range(lo, hi),
    ),
    selectAll<{ region: string | null }>((lo, hi) =>
      supabase
        .from('company_locations')
        .select('region')
        .not('region', 'is', null)
        .order('id')
        .range(lo, hi),
    ),
    selectAll<{ country: string | null }>((lo, hi) =>
      supabase
        .from('company_locations')
        .select('country')
        .not('country', 'is', null)
        .order('id')
        .range(lo, hi),
    ),
    supabase.rpc('capability_counts'),
    supabase.from('profiles').select('id, full_name, email').order('email'),
    supabase
      .from('saved_views')
      .select('id, name, path, query, shared, owner_id')
      .order('created_at'),
    currentProfile(),
  ]);

  const types = [...new Set((facets ?? []).map((f) => f.type).filter(Boolean))].sort();
  const regions = [...new Set((regionRows ?? []).map((f) => f.region).filter(Boolean))].sort();
  const countries = [...new Set((countryRows ?? []).map((f) => f.country).filter(Boolean))].sort();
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
          <h1 className="text-2xl font-semibold tracking-tight">Companies</h1>
          <p className="mt-1 text-sm text-black/55">
            {total.toLocaleString()} match{total === 1 ? '' : 'es'}
          </p>
        </div>
        {writable && (
          <Link href="/companies/new" className="btn-primary">
            Add company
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
            label="State / province"
            value={region}
            options={regions as string[]}
            current={sp}
            param="region"
          />
          {countries.length > 0 && (
            <FilterSelect
              label="Country"
              value={country}
              options={countries as string[]}
              current={sp}
              param="country"
            />
          )}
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
          <span className="mr-1 text-xs font-medium text-black/40">Tier</span>
          <Pill href={withFilter(sp, 'tier')} active={!tier}>
            Any
          </Pill>
          {TIERS.map((t) => (
            <Pill key={t} href={withFilter(sp, 'tier', t)} active={tier === t}>
              {t}
            </Pill>
          ))}

          <span className="ml-4 mr-1 text-xs font-medium text-black/40">Owner</span>
          <Pill href={withFilter(sp, 'owner')} active={!owner}>
            Anyone
          </Pill>
          {(members ?? []).map((m) => (
            <Pill key={m.id} href={withFilter(sp, 'owner', m.id)} active={owner === m.id}>
              {displayName(m)}
            </Pill>
          ))}
          <Pill href={withFilter(sp, 'owner', 'none')} active={owner === 'none'}>
            Unassigned
          </Pill>

          <span className="ml-4 mr-1 text-xs font-medium text-black/40">Status</span>
          <Pill href={withFilter(sp, 'status')} active={!status}>
            Any
          </Pill>
          {STATUSES.map((s) => (
            <Pill key={s} href={withFilter(sp, 'status', s)} active={status === s}>
              {STATUS_LABELS[s]}
            </Pill>
          ))}

          <span className="ml-4 mr-1 text-xs font-medium text-black/40">Attention</span>
          <Pill href={withFilter(sp, 'cold', cold ? undefined : '1')} active={!!cold}>
            Going cold
          </Pill>
          <Pill href={withFilter(sp, 'archived', archived ? undefined : '1')} active={!!archived}>
            Archived
          </Pill>
        </div>

        {me && (
          <div className="border-t border-black/[0.07] pt-3">
            <SavedViews
              views={(views ?? []) as SavedView[]}
              path="/companies"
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
                tick companies to assign, re-tier or delete them in bulk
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
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{c.name}</div>
                      <div className="mt-0.5 truncate text-xs text-black/50">
                        {[
                          c.type,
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

                    {c.owner_id && (
                      <span className="hidden shrink-0 text-xs text-black/45 md:block">
                        {displayName(
                          c.profiles as unknown as { full_name: string | null; email: string } | null,
                        )}
                      </span>
                    )}

                    {contactCount > 0 && (
                      <span className="hidden shrink-0 text-xs text-black/40 sm:block">
                        {contactCount} contact{contactCount === 1 ? '' : 's'}
                      </span>
                    )}

                    {c.amount !== null && c.amount !== undefined && (
                      <span className="hidden w-20 shrink-0 text-right text-xs tabular-nums text-black/55 sm:block">
                        {money(Number(c.amount))}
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

                    {c.tier && (
                      <span className={`chip shrink-0 ${TIER_STYLES[c.tier] ?? ''}`}>{c.tier}</span>
                    )}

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
            No companies match.{' '}
            <Link href="/companies" className="underline">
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
          members={members ?? []}
          formId="bulk"
          isAdmin={me?.role === 'admin'}
          archived={!!archived}
        />
      )}
      </form>

      {lastPage > 1 && (
        <div className="flex items-center justify-between text-sm">
          <PageLink sp={sp} page={page - 1} disabled={page <= 1}>
            ← Previous
          </PageLink>
          <span className="text-black/45">
            Page {page} of {lastPage}
          </span>
          <PageLink sp={sp} page={page + 1} disabled={page >= lastPage}>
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
  value,
  options,
  current,
  param,
}: {
  label: string;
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
        <option value="">All {label.toLowerCase()}s</option>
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
  sp,
  page,
  disabled,
  children,
}: {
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
    <Link href={`/companies?${params}`} className="btn-ghost">
      {children}
    </Link>
  );
}
