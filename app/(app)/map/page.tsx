import Link from 'next/link';
import { countryOptions } from '@/lib/countries';
import { selectAll, serverClient } from '@/lib/supabase';
import { MapShell } from '@/components/map-shell';
import type { MapPin } from '@/components/company-map';
import { STATUS_LABELS, STATUSES, type Status } from '@/lib/types';

export const dynamic = 'force-dynamic';

type Search = { status?: string; country?: string };

export default async function MapPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { status, country } = await searchParams;
  const supabase = await serverClient();

  type Row = {
    id: string;
    company_id: string;
    label: string | null;
    city: string | null;
    county: string | null;
    area: string | null;
    region: string | null;
    country: string | null;
    latitude: number;
    longitude: number;
    geo_precision: string | null;
    companies: {
      name: string;
      type: string | null;
      status: string;
    };
  };

  // The map is a map of places, so it reads locations and joins the company on,
  // rather than the other way round. `!inner` is right here: a location with no
  // company is not a thing, and the filters below are company filters.
  // Built per page rather than once: `selectAll` walks ranges, and a query
  // builder cannot have `.range()` applied twice. A map with a thousand-pin
  // ceiling is a map that quietly leaves out the newest sites.
  const page = (from: number, to: number, located = true) => {
    let query = supabase
      .from('company_locations')
      .select(
        // One literal: supabase-js parses the select string as a type.
        'id, company_id, label, city, county, area, region, country, latitude, longitude, geo_precision, companies!inner(id, name, type, status)',
      )
      .order('id')
      .range(from, to);
    if (located) query = query.not('latitude', 'is', null);
    else query = query.is('latitude', null).not('city', 'is', null);

    if (status && STATUSES.includes(status as Status)) query = query.eq('companies.status', status);
    if (country) query = query.eq('country', country);
    return query.then((r) => ({ data: r.data as unknown as Row[] | null, error: r.error }));
  };

  const [{ data, error }, { count: totalCount }, { count: locatedCount }, { data: countryRows }] =
    await Promise.all([
      selectAll<Row>((a, b) => page(a, b)),
      supabase.from('companies').select('id', { count: 'exact', head: true }),
      // Companies with at least one located place. `!inner` would count a
      // company once per location, so the distinct count comes from the parent
      // side of the join instead.
      supabase
        .from('companies')
        .select('id, company_locations!inner(id)', { count: 'exact', head: true })
        .not('company_locations.latitude', 'is', null),
      supabase.rpc('company_facets'),
    ]);

  // Places not geocoded yet still go on the map, at their city: borrowed from
  // any company already placed in the same city and state. A background task
  // geocodes the rest slowly; until then these show as approximate.
  const cityKey = (r: { city: string | null; region: string | null }) =>
    `${(r.city ?? '').trim().toLowerCase()}|${(r.region ?? '').trim().toLowerCase()}`;
  const cityAt = new Map<string, { latitude: number; longitude: number }>();
  for (const r of data ?? []) if (r.city) cityAt.set(cityKey(r), r);
  const { data: unplaced } = await selectAll<Row>((a, b) => page(a, b, false));
  const borrowed = (unplaced ?? [])
    .filter((r) => cityAt.has(cityKey(r)))
    .map((r) => ({ ...r, ...cityAt.get(cityKey(r))!, geo_precision: 'city' }));

  const pins: MapPin[] = [...(data ?? []), ...borrowed].map((r) => ({
    id: r.id,
    companyId: r.company_id,
    name: r.companies.name,
    place: r.label,
    city: r.city,
    county: r.county,
    area: r.area,
    region: r.region,
    country: r.country,
    type: r.companies.type,
    status: r.companies.status,
    latitude: r.latitude,
    longitude: r.longitude,
    precise: r.geo_precision === 'address',
  }));

  const missing = (totalCount ?? 0) - (locatedCount ?? 0);
  const sp: Search = { status, country };
  const countries = countryOptions(((countryRows as { countries?: string[] } | null)?.countries ?? []) as string[]);
  const link = (key: keyof Search, value?: string) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && k !== key) p.set(k, v);
    if (value) p.set(key, value);
    const qs = p.toString();
    return `/map${qs ? `?${qs}` : ''}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Map</h1>
          <p className="mt-1 text-sm text-black/55">
            {new Set(pins.map((p) => p.companyId)).size.toLocaleString()} companies ·{' '}
            {pins.length.toLocaleString()} locations shown
            {missing > 0 && !status && !country && (
              <> · <span className="text-black/40">{missing} without a location</span></>
            )}
          </p>
        </div>
      </div>

      <div className="card flex flex-wrap items-center gap-1 p-3">
        <span className="mr-1 text-xs font-medium text-black/40">Status</span>
        <Pill href={link('status')} active={!status}>Any</Pill>
        {STATUSES.map((s) => (
          <Pill key={s} href={link('status', s)} active={status === s}>{STATUS_LABELS[s]}</Pill>
        ))}

        {countries.length > 1 && (
          <>
            <span className="ml-4 mr-1 text-xs font-medium text-black/40">Country</span>
            <Pill href={link('country')} active={!country}>Anywhere</Pill>
            {countries.map((c) => (
              <Pill key={c} href={link('country', c)} active={country === c}>{c}</Pill>
            ))}
          </>
        )}
      </div>

      {error && <p className="text-sm text-danger">{error.message}</p>}

      {pins.length === 0 ? (
        <div className="card px-5 py-12 text-center text-sm text-black/50">
          Nothing to show.{' '}
          <Link href="/map" className="underline">Clear filters</Link>
        </div>
      ) : (
        <MapShell pins={pins} />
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
