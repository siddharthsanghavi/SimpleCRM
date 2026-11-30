import { HunterDiscover } from '@/components/hunter-discover';
import { serverClient } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

/**
 * Find companies you do not have yet, with Hunter.io Discover.
 *
 * The suggested places are the US cities the map already shows the most of,
 * so the search deepens where the list is already strong.
 */
export default async function DiscoverPage() {
  const supabase = await serverClient();
  // Counted in the database (migration 027) rather than by reading every location.
  const { data } = await supabase.rpc('top_cities', { p_country: 'United States', p_limit: 15 });
  const cities = ((data ?? []) as { city: string; region: string; n: number }[]).map((c) => ({ ...c, n: Number(c.n) }));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <h1 className="text-xl font-semibold">Discover companies</h1>
        <p className="mt-1 text-sm text-black/50">
          Searches Hunter.io for companies by place, size and keywords. Discover calls are free; each
          returns up to 100 companies, so narrow searches (one city, one size band) dig deeper.
        </p>
      </header>
      <HunterDiscover cities={cities} />
    </div>
  );
}
