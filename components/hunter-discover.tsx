'use client';

import { useEffect, useState } from 'react';
import {
  addDiscovered,
  discoverCompanies,
  hunterUsage,
  type DiscoveredCompany,
} from '@/app/hunter-actions';

const HEADCOUNTS = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1001-5000', '5001-10000', '10001+'];

const STATE_CODES: Record<string, string> = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO',
  Connecticut: 'CT', Delaware: 'DE', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID',
  Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA',
  Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN',
  Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV',
  'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY',
  'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR',
  Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD',
  Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA',
  'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
};

type Place = { label: string; city?: string; region: string; group?: string };

// Startup hubs. Hunter matches a headquarters city exactly, so the hubs are
// listed one by one rather than as a metro area.
const HUBS: Place[] = [
  { label: 'All of California', region: 'California', group: 'Bay Area' },
  ...['San Francisco', 'Palo Alto', 'Mountain View', 'Menlo Park', 'Redwood City', 'San Jose', 'Sunnyvale',
    'Santa Clara', 'Oakland', 'Berkeley', 'Emeryville', 'South San Francisco', 'San Carlos', 'Fremont',
  ].map((city) => ({ label: `${city}, CA`, city, region: 'California', group: 'Bay Area' })),
  { label: 'All of Massachusetts', region: 'Massachusetts', group: 'Boston' },
  ...['Boston', 'Cambridge', 'Somerville', 'Waltham', 'Watertown', 'Burlington', 'Lexington', 'Woburn',
    'Bedford', 'Billerica',
  ].map((city) => ({ label: `${city}, MA`, city, region: 'Massachusetts', group: 'Boston' })),
  ...(
    [
      ['Denver', 'Colorado', 'CO', 'Denver'], ['Boulder', 'Colorado', 'CO', 'Denver'],
      ['Golden', 'Colorado', 'CO', 'Denver'], ['Louisville', 'Colorado', 'CO', 'Denver'],
      ['Broomfield', 'Colorado', 'CO', 'Denver'], ['Centennial', 'Colorado', 'CO', 'Denver'],
      ['Colorado Springs', 'Colorado', 'CO', 'Denver'],
      ['Los Angeles', 'California', 'CA', 'Other hubs'], ['El Segundo', 'California', 'CA', 'Other hubs'],
      ['Hawthorne', 'California', 'CA', 'Other hubs'], ['Long Beach', 'California', 'CA', 'Other hubs'],
      ['Torrance', 'California', 'CA', 'Other hubs'], ['Seattle', 'Washington', 'WA', 'Other hubs'],
      ['Redmond', 'Washington', 'WA', 'Other hubs'], ['Kent', 'Washington', 'WA', 'Other hubs'],
      ['Austin', 'Texas', 'TX', 'Other hubs'], ['Houston', 'Texas', 'TX', 'Other hubs'],
      ['Pittsburgh', 'Pennsylvania', 'PA', 'Other hubs'], ['Huntsville', 'Alabama', 'AL', 'Other hubs'],
    ] as const
  ).map(([city, region, code, group]) => ({ label: `${city}, ${code}`, city, region, group })),
];

// Hard tech, deep tech, frontier tech: any of these words.
const DEEP_TECH =
  'robotics, semiconductors, quantum, fusion, nuclear, space, aerospace, autonomous vehicles, drones, ' +
  'hardware, photonics, advanced materials, batteries, energy storage, climate tech, biotech, ' +
  'synthetic biology, defense technology, AI infrastructure, manufacturing technology';
type Hit = DiscoveredCompany & { city?: string; region: string; from: string };
type Call = { label: string; returned: number; total: number; error?: string };

// Hunter allows 50 Discover calls a minute; a sweep stays well under it.
const pause = () => new Promise((r) => setTimeout(r, 1300));

const chip = (on: boolean) =>
  `rounded-full px-3 py-1 text-xs font-medium ${
    on ? 'bg-ink text-white' : 'bg-black/[0.05] text-black/60 hover:bg-black/10'
  }`;

/**
 * The Discover search panel. A "sweep" is one Hunter call per place (and per
 * size band, when split), merged and de-duplicated by domain; the usage box
 * logs every call so you can see what a sweep actually costs.
 */
export function HunterDiscover({ cities }: { cities: { city: string; region: string; n: number }[] }) {
  const places: Place[] = [
    ...HUBS,
    { label: 'All of Georgia', region: 'Georgia', group: 'Georgia' },
    ...cities.map((c) => ({
      label: `${c.city}, ${STATE_CODES[c.region] ?? c.region}`,
      city: c.city,
      region: c.region,
      group: 'Georgia',
    })),
  ];
  const [picked, setPicked] = useState<string[]>([]);
  const [extraCity, setExtraCity] = useState('');
  const [extraState, setExtraState] = useState('GA');
  const [keywords, setKeywords] = useState('');
  const [sizes, setSizes] = useState<string[]>([]);
  const [splitSizes, setSplitSizes] = useState(false);
  const [institutions, setInstitutions] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [calls, setCalls] = useState<Call[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [usage, setUsage] = useState('');
  const [message, setMessage] = useState('');
  const [hideKnown, setHideKnown] = useState(true);

  const refreshUsage = () =>
    hunterUsage().then((u) =>
      setUsage(
        'error' in u
          ? u.error
          : `Plan: ${u.plan} · paid searches left: ${u.searches ?? '?'}${u.resetDate ? ` · resets ${u.resetDate}` : ''}`,
      ),
    );
  useEffect(() => {
    refreshUsage();
  }, []);

  async function run() {
    const targets: Place[] = places.filter((p) => picked.includes(p.label));
    if (extraCity.trim()) {
      const code = extraState.trim().toUpperCase();
      const region = Object.keys(STATE_CODES).find((k) => STATE_CODES[k] === code) ?? code;
      targets.push({ label: `${extraCity.trim()}, ${code}`, city: extraCity.trim(), region });
    }
    if (!targets.length) return setMessage('Pick at least one place.');
    const bands = splitSizes ? (sizes.length ? sizes : HEADCOUNTS).map((s) => [s]) : [sizes];
    const words = keywords.split(',').map((k) => k.trim()).filter(Boolean);

    setMessage('');
    const seen = new Map(hits.map((h) => [h.domain, h]));
    const total = targets.length * bands.length;
    let n = 0;
    outer: for (const place of targets) {
      for (const band of bands) {
        n++;
        setBusy(`Searching ${n} of ${total}…`);
        const label = [place.label, band.join('/') || null, words.join(', ') || null].filter(Boolean).join(' · ');
        const r = await discoverCompanies({
          city: place.city,
          state: STATE_CODES[place.region],
          keywords: words,
          headcount: band,
          includeInstitutions: institutions,
        });
        setCalls((prev) => [{ label, returned: r.companies.length, total: r.results, error: r.error }, ...prev]);
        for (const c of r.companies) {
          if (!seen.has(c.domain)) seen.set(c.domain, { ...c, city: place.city, region: place.region, from: label });
        }
        setHits([...seen.values()]);
        if (r.error) break outer;
        if (n < total) await pause();
      }
    }
    setBusy('');
    refreshUsage();
  }

  async function add() {
    const picks = hits.filter((h) => chosen.has(h.domain) && !h.known);
    setBusy('Adding…');
    const r = await addDiscovered(
      picks.map((h) => ({ domain: h.domain, name: h.name, city: h.city, region: h.region })),
      picks[0]?.from ?? 'search',
    );
    setBusy('');
    if (r.error) return setMessage(r.error);
    setMessage(`Added ${r.added} companies.`);
    setHits((list) => list.map((h) => (chosen.has(h.domain) ? { ...h, known: h.name } : h)));
    setChosen(new Set());
  }

  const shown = hits.filter((h) => !hideKnown || !h.known);
  const newCount = hits.filter((h) => !h.known).length;

  return (
    <div className="space-y-4">
      <section className="card space-y-4 p-5">
        <div>
          <div className="label">Places</div>
          {['Bay Area', 'Boston', 'Denver', 'Other hubs', 'Georgia'].map((g) => {
            const group = places.filter((p) => p.group === g);
            const all = group.every((p) => picked.includes(p.label));
            return (
              <div key={g} className="mt-2 flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setPicked((l) =>
                      all
                        ? l.filter((x) => !group.some((p) => p.label === x))
                        : [...new Set([...l, ...group.filter((p) => !p.label.startsWith('All of')).map((p) => p.label)])],
                    )
                  }
                  className="w-20 shrink-0 text-left text-xs font-semibold text-black/50 hover:underline"
                >
                  {g}
                </button>
                {group.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() =>
                      setPicked((l) => (l.includes(p.label) ? l.filter((x) => x !== p.label) : [...l, p.label]))
                    }
                    className={chip(picked.includes(p.label))}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            );
          })}
          <div className="mt-2 flex gap-2">
            <input
              value={extraCity}
              onChange={(e) => setExtraCity(e.target.value)}
              placeholder="Another city"
              className="field w-48 py-1.5 text-sm"
            />
            <input
              value={extraState}
              onChange={(e) => setExtraState(e.target.value)}
              placeholder="State"
              maxLength={2}
              className="field w-16 py-1.5 text-sm uppercase"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="kw">
              Keywords (comma separated, any match)
            </label>
            <input
              id="kw"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="robotics, aerospace, automation"
              className="field mt-1 text-sm"
            />
            <button type="button" onClick={() => setKeywords(DEEP_TECH)} className="mt-1 text-xs text-black/50 hover:underline">
              Use deep tech keywords
            </button>
          </div>
          <div>
            <div className="label">Company size (people)</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {HEADCOUNTS.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setSizes((l) => (l.includes(h) ? l.filter((x) => x !== h) : [...l, h]))}
                  className={chip(sizes.includes(h))}
                >
                  {h}
                </button>
              ))}
            </div>
            <label className="mt-2 flex items-center gap-2 text-xs text-black/60">
              <input type="checkbox" checked={splitSizes} onChange={(e) => setSplitSizes(e.target.checked)} />
              Search each size separately (gets past the 100-per-search cap)
            </label>
            <label className="mt-1 flex items-center gap-2 text-xs text-black/60">
              <input type="checkbox" checked={institutions} onChange={(e) => setInstitutions(e.target.checked)} />
              Include schools, government and nonprofits
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={run} disabled={!!busy} className="btn-primary">
            {busy || 'Search'}
          </button>
          <span className="text-xs text-black/45">{usage}</span>
        </div>
        {message && <p className="text-sm">{message}</p>}
      </section>

      {calls.length > 0 && (
        <section className="card p-4 text-xs">
          <div className="mb-1 font-medium">
            Usage: {calls.length} Discover call{calls.length === 1 ? '' : 's'} this visit
          </div>
          <ul className="max-h-40 space-y-0.5 overflow-auto text-black/60">
            {calls.map((c, i) => (
              <li key={i}>
                {c.label}:{' '}
                {c.error ? (
                  <span className="text-danger">{c.error}</span>
                ) : (
                  `${c.returned} shown of ${c.total.toLocaleString()} matches`
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {hits.length > 0 && (
        <section className="card p-4">
          <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
            <span>
              {hits.length} found · <strong>{newCount} new</strong>
            </span>
            <label className="flex items-center gap-1 text-xs text-black/60">
              <input type="checkbox" checked={hideKnown} onChange={(e) => setHideKnown(e.target.checked)} />
              Hide ones already in the CRM
            </label>
            <button
              type="button"
              className="btn-ghost py-1 text-xs"
              onClick={() => setChosen(new Set(shown.filter((h) => !h.known).map((h) => h.domain)))}
            >
              Select all new
            </button>
            <button type="button" onClick={add} disabled={!chosen.size || !!busy} className="btn-primary py-1 text-xs">
              Add {chosen.size} to companies
            </button>
          </div>
          <ul className="divide-y divide-black/5 text-sm">
            {shown.map((h) => (
              <li key={h.domain} className="flex items-center gap-3 py-1.5">
                <input
                  type="checkbox"
                  disabled={!!h.known}
                  checked={chosen.has(h.domain)}
                  onChange={() =>
                    setChosen((s) => {
                      const next = new Set(s);
                      if (next.has(h.domain)) next.delete(h.domain);
                      else next.add(h.domain);
                      return next;
                    })
                  }
                />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`https://www.google.com/s2/favicons?domain=${h.domain}&sz=32`}
                  alt=""
                  width={16}
                  height={16}
                  referrerPolicy="no-referrer"
                />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{h.name}</span>{' '}
                  <a
                    href={`https://${h.domain}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-black/45 hover:underline"
                  >
                    {h.domain}
                  </a>
                </span>
                <span className="shrink-0 text-xs text-black/45">
                  {h.known ? `In CRM as ${h.known}` : `${h.emails} emails · ${h.city ?? h.region}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
