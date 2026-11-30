'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { findFunding, notYetChecked } from '@/app/funding-actions';
import type { Area } from '@/lib/regions';

/**
 * Looks up investors and owners (Wikidata) and funding filings (SEC Form D)
 * for every company in an area not checked yet. Both sources are free, so the
 * cap per run is only about keeping a click from taking all afternoon.
 */
export function EnrichArea({ area }: { area: Area }) {
  const [busy, setBusy] = useState('');
  const [report, setReport] = useState('');
  const [max, setMax] = useState(100);
  const router = useRouter();

  async function run() {
    setReport('');
    setBusy('Finding companies to check…');
    const ids = (await notYetChecked(area)).slice(0, max);
    if (!ids.length) {
      setBusy('');
      return setReport('Every company here has already been checked.');
    }
    const total = { wikidata: 0, sec: 0, created: 0, links: 0 };
    let warning = '';
    for (let i = 0; i < ids.length; i += 4) {
      setBusy(`Checking ${Math.min(i + 4, ids.length)} of ${ids.length}…`);
      const r = await findFunding(ids.slice(i, i + 4));
      total.wikidata += r.wikidata;
      total.sec += r.sec;
      total.created += r.created;
      total.links += r.links;
      if (r.error) warning = r.error;
    }
    setBusy('');
    setReport(
      `Checked ${ids.length}: Wikidata had investors or owners for ${total.wikidata}, SEC Form D filings for ${total.sec}. ` +
        `${total.links} links, ${total.created} new firms or owners.${warning ? ` ${warning}` : ''}`,
    );
    router.refresh();
  }

  return (
    <div className="flex flex-col items-end gap-1 text-xs">
      <div className="flex items-center gap-2">
        <label className="text-black/50">
          Up to{' '}
          <input
            type="number"
            min={1}
            max={500}
            value={max}
            onChange={(e) => setMax(Number(e.target.value) || 1)}
            className="field inline w-16 py-1 text-xs"
          />{' '}
          companies
        </label>
        <button type="button" onClick={run} disabled={!!busy} className="btn-primary py-1 text-xs">
          {busy || 'Find investors (Wikidata + SEC)'}
        </button>
      </div>
      {report && <p className="max-w-md text-right text-black/60">{report}</p>}
    </div>
  );
}
