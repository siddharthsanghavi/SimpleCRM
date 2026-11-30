import Link from 'next/link';
import { currentProfile, selectAll, serverClient } from '@/lib/supabase';
import { loadRottingRules } from '@/lib/settings';
import { PipelineBoard, type BoardCompany } from '@/components/pipeline-board';
import { PipelineChart, PipelineLinks, type Flow, type StageCount } from '@/components/pipeline-chart';
import {
  STATUS_LABELS,
  STATUSES,
  STATUS_PROBABILITY,
  canWrite,
  isCold,
  locationSummary,
  money,
  primaryLocation,
  type Status,
} from '@/lib/types';

// Read fresh on every visit, so the chart reflects the current state rather
// than whatever was true when the page was last built.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function PipelinePage() {
  const supabase = await serverClient();

  type Row = {
    id: string;
    name: string;
    status: string;
    amount: number | string | null;
    last_touch_at: string | null;
    archived_at: string | null;
    company_locations: { city: string | null; region: string | null; country: string | null; is_primary: boolean }[] | null;
  };

  // One round, not two: the profile and the rotting rules used to be fetched
  // only after everything else had come back.
  const [{ data: companies }, { data: events }, me, rotting] = await Promise.all([
    // The board draws every company, so it has to have every company. A plain
    // `.limit(5000)` returned exactly 1,000 — see `selectAll`.
    selectAll<Row>((from, to) =>
      supabase
        .from('companies')
        .select(
          'id, name, status, amount, last_touch_at, archived_at, company_locations(city, region, country, is_primary)',
        )
        .is('archived_at', null)
        .order('name')
        // A tie-break on id keeps the pages disjoint when two companies share a
        // name; without it a row can appear on both sides of a page boundary.
        .order('id')
        .range(from, to)
        .then((r) => ({ data: r.data as unknown as Row[] | null, error: r.error })),
    ),
    supabase
      .from('status_events')
      .select('from_status, to_status, changed_at, companies(id, name)')
      .order('changed_at', { ascending: false })
      .limit(400),
    currentProfile(),
    loadRottingRules(),
  ]);

  const rows = companies ?? [];

  const stages: StageCount[] = STATUSES.map((s) => ({
    status: s,
    count: rows.filter((r) => r.status === s).length,
  }));

  // Count real transitions. The seeded "entered at creation" rows have a null
  // from_status and are excluded, so an arrow only shows movement someone caused.
  const flowMap = new Map<string, number>();
  for (const e of events ?? []) {
    if (!e.from_status) continue;
    const k = `${e.from_status}>${e.to_status}`;
    flowMap.set(k, (flowMap.get(k) ?? 0) + 1);
  }
  const flows: Flow[] = [...flowMap].map(([k, count]) => {
    const [from, to] = k.split('>');
    return { from: from as Status, to: to as Status, count };
  });

  const recent = (events ?? []).filter((e) => e.from_status).slice(0, 12);


  // Money, weighted by how likely each stage is to land. Committed counts in
  // full; declined and dormant count for nothing.
  const weighted = rows.reduce(
    (sum, r) => sum + (Number(r.amount ?? 0) * STATUS_PROBABILITY[r.status as Status]),
    0,
  );
  const committed = rows
    .filter((r) => r.status === 'committed')
    .reduce((sum, r) => sum + Number(r.amount ?? 0), 0);
  const anyMoney = rows.some((r) => r.amount !== null);

  const board: BoardCompany[] = rows.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    status: r.status as Status,
    city: locationSummary(primaryLocation(r.company_locations)),
    amount: r.amount === null ? null : Number(r.amount),
    last_touch_at: (r.last_touch_at as string | null) ?? null,
    cold: isCold(r.status as Status, r.last_touch_at as string | null, rotting),
  }));


  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Pipeline</h1>
        <p className="mt-1 text-sm text-black/55">
          Where every company stands, from first prospect to committed.
        </p>
      </div>

      <PipelineBoard companies={board} writable={canWrite(me)} />

      <PipelineChart stages={stages} flows={flows} />
      <PipelineLinks stages={stages} />

      <div>
        <section className="card overflow-hidden">
          <h2 className="border-b border-black/10 px-5 py-3 text-sm font-semibold">
            Recent status changes
          </h2>
          {recent.length > 0 ? (
            <ul className="divide-y divide-black/5">
              {recent.map((e, i) => {
                const co = e.companies as unknown as { id: string; name: string } | null;
                return (
                  <li key={i} className="px-5 py-3 text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      {co ? (
                        <Link href={`/companies/${co.id}`} className="font-medium hover:underline">
                          {co.name}
                        </Link>
                      ) : (
                        <span className="font-medium">(deleted)</span>
                      )}
                      <span className="shrink-0 text-xs text-black/40">
                        {new Date(e.changed_at).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-black/55">
                      {STATUS_LABELS[e.from_status as Status]} → {STATUS_LABELS[e.to_status as Status]}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-5 py-8 text-sm text-black/45">
              No status changes yet. Move a company along and it will appear here.
            </p>
          )}
        </section>

      </div>
    </div>
  );
}
