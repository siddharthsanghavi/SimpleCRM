// Street-level geocoding, run by the app instead of by hand.
//
// WHY AN EDGE FUNCTION AND NOT THE DATABASE
// The `http` extension is installed and can reach most hosts, but TLS to some
// geocoders fails from Postgres ("SSL_ERROR_SYSCALL") while the same request
// succeeds from Deno and from curl. So the HTTP call lives here. This is also
// the only place a service-role key is used — it never enters the Next.js app,
// which is what keeps "no service-role key in the app" true.
//
// WHY NOMINATIM
// The CRM used to be one US state and used the Census Bureau's batch geocoder,
// which is US-only. Locations can now be anywhere, so this asks OpenStreetMap's
// Nominatim instead: free, no key, worldwide. Its usage policy allows one
// request a second with an identifying User-Agent, so batches are small and
// paced, and the panel in the app simply runs them one after another.
//
// VALIDATION IS THE POINT
// Every wrong geocode still arrives as a confident answer — a past run put a
// town several hundred kilometres out and reported a 100% hit rate. So a match
// is only written if it lands in the country on file (when there is one) AND
// within MAX_DRIFT_KM of the town centre we already trust (when there is one).
// Anything else is reported, not saved, and marked so it is not retried until
// somebody edits the address.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.10';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
// Nominatim blocks generic or missing agents: name the product and a contact.
const USER_AGENT = 'simplecrm-geocoder/1.0 (https://github.com/siddharthsanghavi/SimpleCRM)';
const MAX_DRIFT_KM = 40;
// One request a second, and an Edge Function has a wall-clock limit: a batch
// of 40 takes about 45 seconds, comfortably inside it.
const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 80;
const PAUSE_MS = 1100;

type Pending = {
  id: string;
  address: string;
  city: string | null;
  region: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
};

type Hit = { lat: string; lon: string; address?: { country?: string } };

const km = (aLat: number, aLon: number, bLat: number, bLon: number) =>
  111.045 * Math.sqrt((aLat - bLat) ** 2 + ((aLon - bLon) * Math.cos((aLat * Math.PI) / 180)) ** 2);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Pending: never placed, or placed only at a town centre. 'unmatched' rows are
// left alone until an edit clears geo_precision and puts them back in line.
const PENDING = 'geo_precision.is.null,geo_precision.eq.city';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });

  const url = Deno.env.get('SUPABASE_URL')!;
  const auth = req.headers.get('Authorization') ?? '';

  // Authorise as the CALLER, not as the service role: this rewrites shared
  // records, so it is admin-only and RLS is not the thing being trusted.
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: isAdmin, error: adminErr } = await asUser.rpc('is_admin');
  if (adminErr || !isAdmin) {
    return Response.json({ error: 'Admins only.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const limit = Math.min(Math.max(Number(body.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);

  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // Locations, not companies: a company with three plants has three addresses
  // to place. See supabase/migrations/015_company_locations.sql.
  const { data: pending, error } = await db
    .from('company_locations')
    .select('id, address, city, region, country, latitude, longitude')
    .not('address', 'is', null)
    .not('address', 'ilike', '%verify%')
    .or(PENDING)
    .limit(limit);

  if (error) return Response.json({ error: error.message }, { status: 500 });

  const rows = (pending ?? []) as Pending[];
  if (rows.length === 0) {
    return Response.json({ processed: 0, updated: 0, remaining: 0, done: true });
  }

  let updated = 0;
  const unmatched: string[] = [];
  const suspect: { id: string; km: number }[] = [];
  const giveUp = async (id: string) => {
    await db.from('company_locations').update({ geo_precision: 'unmatched' }).eq('id', id);
  };

  for (const [i, row] of rows.entries()) {
    if (i > 0) await sleep(PAUSE_MS);

    // The address may already carry the city; repeating it does no harm, and
    // a bare street without its town is the commonest way to match the wrong
    // one.
    const q = [row.address, row.city, row.region, row.country].filter(Boolean).join(', ');
    const params = new URLSearchParams({
      q,
      format: 'jsonv2',
      limit: '1',
      addressdetails: '1',
      'accept-language': 'en',
    });

    const res = await fetch(`${NOMINATIM}?${params}`, { headers: { 'User-Agent': USER_AGENT } });
    if (res.status === 429) break; // Asked to slow down: stop, keep what is done.
    if (!res.ok) {
      unmatched.push(row.id);
      continue;
    }

    const [hit] = ((await res.json()) as Hit[]) ?? [];
    const lat = Number(hit?.lat);
    const lon = Number(hit?.lon);
    if (!hit || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      unmatched.push(row.id);
      await giveUp(row.id);
      continue;
    }

    // Wrong country: a street name that exists in two places.
    if (row.country && hit.address?.country && !same(row.country, hit.address.country)) {
      suspect.push({ id: row.id, km: -1 });
      await giveUp(row.id);
      continue;
    }

    // Confident but wrong: a match in the wrong town is still in the country.
    if (row.latitude != null && row.longitude != null) {
      const drift = km(lat, lon, row.latitude, row.longitude);
      if (drift > MAX_DRIFT_KM) {
        suspect.push({ id: row.id, km: Math.round(drift) });
        await giveUp(row.id);
        continue;
      }
    }

    const { error: upErr } = await db.rpc('set_location_point', { p_id: row.id, p_lat: lat, p_lon: lon });
    if (!upErr) updated++;
  }

  const { count: remaining } = await db
    .from('company_locations')
    .select('id', { count: 'exact', head: true })
    .not('address', 'is', null)
    .not('address', 'ilike', '%verify%')
    .or(PENDING);

  return Response.json({
    processed: rows.length,
    updated,
    unmatched: unmatched.length,
    suspect,
    remaining: remaining ?? 0,
    done: (remaining ?? 0) === 0,
  });
});
