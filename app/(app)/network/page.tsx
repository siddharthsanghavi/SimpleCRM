import Link from 'next/link';
import { CompanyWeb } from '@/components/company-web';
import { EnrichArea } from '@/components/enrich-area';
import { neighbourhood } from '@/app/network-actions';
import { currentProfile, serverClient } from '@/lib/supabase';
import { AREAS, type Area } from '@/lib/regions';
import { canWrite } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * The company web: who funds and owns whom, drawn one neighbourhood at a time.
 * The page only sends the busiest firms and the first neighbourhood; clicking
 * a node fetches the next one, so the browser never holds the whole table.
 */
export default async function NetworkPage({
  searchParams,
}: {
  searchParams: Promise<{ area?: string; focus?: string }>;
}) {
  const sp = await searchParams;
  const area = sp.area && sp.area in AREAS ? (sp.area as Area) : null;
  const supabase = await serverClient();
  const me = await currentProfile();

  // Firms ranked by how many companies they back, counted in the database.
  const { data: firms, error } = await supabase
    .from('companies')
    .select('id, name, company_relations!company_relations_source_id_fkey(count)')
    .eq('category', 'investor')
    .limit(1000);
  const top = (firms ?? [])
    .map((f) => ({
      id: f.id as string,
      name: f.name as string,
      n: ((f.company_relations as unknown as { count: number }[])[0]?.count ?? 0) as number,
    }))
    .filter((f) => f.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 15);

  const start = sp.focus ?? top[0]?.id;
  const initial = start ? await neighbourhood(start, area) : null;

  const tab = (key: string, label: string, on: boolean) => (
    <Link
      key={key}
      href={key === 'all' ? '/network' : `/network?area=${key}`}
      className={`rounded-full px-3 py-1 text-xs font-medium ${
        on ? 'bg-ink text-white' : 'bg-black/[0.05] text-black/60 hover:bg-black/10'
      }`}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Company web</h1>
          <p className="mt-1 text-sm text-black/50">
            Who funds and owns whom{area ? ` in the ${AREAS[area].label}` : ''}. Click any node to move to it.
          </p>
          <nav className="mt-3 flex flex-wrap gap-1">
            {tab('all', 'Everywhere', !area)}
            {(Object.keys(AREAS) as Area[]).map((a) => tab(a, AREAS[a].label, a === area))}
          </nav>
        </div>
        {canWrite(me) && area && <EnrichArea area={area} />}
      </header>

      {error && <p className="text-sm text-danger">{error.message}</p>}
      {!initial || initial.nodes.length <= 1 ? (
        <div className="card p-6 text-sm text-black/60">
          No funding links here yet. Bring in startups from{' '}
          <Link href="/discover" className="underline">
            Discover
          </Link>
          , then use <strong>Find investors</strong> on an area tab.
        </div>
      ) : (
        <CompanyWeb key={area ?? 'all'} initial={initial} top={top} area={area} />
      )}
    </div>
  );
}
