'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { findOrg, neighbourhood, type Neighbourhood } from '@/app/network-actions';
import type { Area } from '@/lib/regions';
import { CompanyLogo } from '@/components/company-logo';

export type WebNode = { id: string; name: string; website: string | null; logo_url: string | null; investor: boolean };
export type WebLink = { source: string; target: string; kind: string; rounds: string[] };

const R1 = 190;
const R2 = 380;

type Placed = { id: string; x: number; y: number; ring: 0 | 1 | 2; angle: number; parent?: string };

/**
 * A radial mind map around one node: the focus in the middle, everything it
 * links to on the inner ring, and their other links on the outer ring. Each
 * child stays inside its parent's slice of the circle, so branches never cross.
 */
function radial(focus: string, adj: Map<string, Set<string>>, rank: (id: string) => number): Placed[] {
  const out: Placed[] = [{ id: focus, x: 0, y: 0, ring: 0, angle: 0 }];
  const ring1 = [...(adj.get(focus) ?? [])].sort((a, b) => rank(b) - rank(a));
  const seen = new Set([focus, ...ring1]);
  const kids = ring1.map((r) => {
    const k = [...(adj.get(r) ?? [])]
      .filter((c) => !seen.has(c))
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, 14);
    k.forEach((c) => seen.add(c));
    return k;
  });
  // Slices are sized by how many children each inner node carries.
  const weights = kids.map((k) => Math.max(1, k.length));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let start = -Math.PI / 2;
  ring1.forEach((id, i) => {
    const span = (weights[i] / total) * Math.PI * 2;
    const mid = start + span / 2;
    out.push({ id, x: Math.cos(mid) * R1, y: Math.sin(mid) * R1, ring: 1, angle: mid, parent: focus });
    kids[i].forEach((c, j) => {
      const a = start + (span * (j + 0.5)) / kids[i].length;
      out.push({ id: c, x: Math.cos(a) * R2, y: Math.sin(a) * R2, ring: 2, angle: a, parent: id });
    });
    start += span;
  });
  return out;
}

type Top = { id: string; name: string; n: number };

export function CompanyWeb({ initial, top, area }: { initial: Neighbourhood; top: Top[]; area: Area | null }) {
  const [hood, setHood] = useState(initial);
  const [pending, start] = useTransition();
  const { nodes, links, focus, total } = hood;
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const l of links) {
      d.set(l.source, (d.get(l.source) ?? 0) + 1);
      d.set(l.target, (d.get(l.target) ?? 0) + 1);
    }
    return d;
  }, [links]);
  const adj = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const l of links) {
      if (!m.has(l.source)) m.set(l.source, new Set());
      if (!m.has(l.target)) m.set(l.target, new Set());
      m.get(l.source)!.add(l.target);
      m.get(l.target)!.add(l.source);
    }
    return m;
  }, [links]);

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setHits([]);
    const t = setTimeout(() => findOrg(q).then(setHits), 250);
    return () => clearTimeout(t);
  }, [query]);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const box = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 640 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width || 800, h: e.contentRect.height || 640 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const placed = useMemo(() => (focus ? radial(focus, adj, (id) => degree.get(id) ?? 0) : []), [focus, adj, degree]);
  const at = new Map(placed.map((p) => [p.id, p]));
  // Fit the view to the rings actually drawn, so a small map isn't a speck.
  const ext0 = Math.max(60, ...placed.map((p) => (p.ring === 2 ? R2 : p.ring === 1 ? R1 : 60))) + 150;
  // Match the drawing to the box's shape, then size text in screen pixels.
  const vbW = Math.max(ext0 * 2, (ext0 * 2 * size.w) / size.h);
  const vbH = (vbW * size.h) / size.w;
  const px = vbW / size.w / zoom;
  const recenter = (id: string) => {
    if (id === focus) return;
    setPan({ x: 0, y: 0 });
    start(async () => setHood(await neighbourhood(id, area)));
  };

  const neighbours = (id: string) =>
    links
      .filter((l) => l.source === id || l.target === id)
      .map((l) => ({ other: byId.get(l.source === id ? l.target : l.source)!, link: l }))
      .filter((n) => n.other);

  // Startups sharing at least one investor with the given company.
  const coInvested = (id: string) => {
    const investors = new Set(links.filter((l) => l.target === id && l.kind === 'investor').map((l) => l.source));
    const counts = new Map<string, number>();
    for (const l of links) {
      if (l.kind === 'investor' && investors.has(l.source) && l.target !== id) {
        counts.set(l.target, (counts.get(l.target) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([cid, n]) => ({ c: byId.get(cid)!, n }));
  };
  const linkOf = (a: string, b: string) =>
    links.find((l) => (l.source === a && l.target === b) || (l.source === b && l.target === a));

  const sel = focus ? byId.get(focus) : null;

  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      <div className="card relative min-h-[640px] flex-1 overflow-hidden">
        <div className="absolute left-3 top-3 z-10 flex flex-col gap-1 text-xs">
          <div className="flex items-center gap-3">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={pending ? 'Loading…' : 'Center on a company…'}
              className="field w-52 py-1 text-xs"
            />
            <span className="flex items-center gap-1 text-black/50">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#7c5cff]" /> investor
            </span>
            <span className="flex items-center gap-1 text-black/50">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#2f9e6b]" /> company
            </span>
          </div>
          {hits.length > 0 && (
            <ul className="card w-52 divide-y divide-black/5 p-0">
              {hits.map((h) => (
                <li key={h.id}>
                  <button
                    type="button"
                    className="block w-full truncate px-2 py-1 text-left hover:bg-black/5"
                    onClick={() => {
                      recenter(h.id);
                      setQuery('');
                    }}
                  >
                    {h.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <svg
          ref={box}
          viewBox={`${-vbW / 2} ${-vbH / 2} ${vbW} ${vbH}`}
          className="h-[640px] w-full cursor-grab touch-none select-none active:cursor-grabbing"
          onPointerDown={(e) => (drag.current = { x: e.clientX, y: e.clientY })}
          onPointerUp={() => (drag.current = null)}
          onPointerLeave={() => (drag.current = null)}
          onPointerMove={(e) => {
            if (!drag.current) return;
            const k = px;
            const dx = (e.clientX - drag.current.x) * k;
            const dy = (e.clientY - drag.current.y) * k;
            drag.current = { x: e.clientX, y: e.clientY };
            setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
          }}
          onWheel={(e) => setZoom((z) => Math.min(3, Math.max(0.4, z * (e.deltaY > 0 ? 0.9 : 1.1))))}
        >
          <g transform={`scale(${zoom}) translate(${pan.x},${pan.y})`}>
            <circle r={R1} fill="none" stroke="currentColor" strokeOpacity={0.08} strokeDasharray="4 6" />
            <circle r={ext0 > R2 ? R2 : 0} fill="none" stroke="currentColor" strokeOpacity={0.08} strokeDasharray="4 6" />
            {placed
              .filter((p) => p.parent)
              .map((p) => {
                const q = at.get(p.parent!)!;
                const l = linkOf(p.id, p.parent!);
                // Bend each curve toward the middle so branches read as a tree.
                const cx = ((p.x + q.x) / 2) * 0.6;
                const cy = ((p.y + q.y) / 2) * 0.6;
                const owner = l && l.kind !== 'investor';
                return (
                  <path
                    key={`e-${p.parent}-${p.id}`}
                    d={`M${q.x},${q.y} Q${cx},${cy} ${p.x},${p.y}`}
                    fill="none"
                    stroke={owner ? '#e08a2e' : '#7c5cff'}
                    strokeOpacity={p.ring === 1 ? 0.55 : 0.3}
                    strokeWidth={(p.ring === 1 ? 1.6 : 1) * px}
                    strokeDasharray={owner ? '4 3' : undefined}
                  />
                );
              })}
            {placed.map((p) => {
              const n = byId.get(p.id);
              if (!n) return null;
              const r = (p.ring === 0 ? 11 : p.ring === 1 ? 7 : 5) * px;
              const colour = n.investor ? '#7c5cff' : '#2f9e6b';
              const right = Math.cos(p.angle) >= 0;
              const lx = p.ring === 0 ? 0 : Math.cos(p.angle) * (r + 5 * px);
              const ly = p.ring === 0 ? r + 12 * px : Math.sin(p.angle) * (r + 5 * px);
              const label = n.name.length > 26 ? `${n.name.slice(0, 25)}…` : n.name;
              return (
                <g
                  key={p.id}
                  className="cursor-pointer"
                  style={{ transform: `translate(${p.x}px,${p.y}px)`, transition: 'transform 400ms ease' }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => recenter(p.id)}
                >
                  <title>{n.name}</title>
                  {n.investor ? (
                    <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={3} fill={colour} stroke="rgb(var(--surface))" strokeWidth={1.5 * px} />
                  ) : (
                    <circle r={r} fill={colour} stroke="rgb(var(--surface))" strokeWidth={1.5 * px} />
                  )}
                  <text
                    x={lx}
                    y={ly}
                    dy="0.35em"
                    textAnchor={p.ring === 0 ? 'middle' : right ? 'start' : 'end'}
                    fontSize={(p.ring === 0 ? 14 : p.ring === 1 ? 12 : 11) * px}
                    fontWeight={p.ring === 0 ? 600 : 400}
                    className="fill-current"
                    style={{ paintOrder: 'stroke' }}
                    stroke="rgb(var(--surface))"
                    strokeWidth={4 * px}
                  >
                    {label}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
        <div className="absolute bottom-3 left-3 text-xs text-black/40">
          Click any node to put it in the middle. Drag to pan, scroll to zoom.
        </div>
      </div>

      <aside className="card w-full shrink-0 p-4 text-sm lg:w-80">
        {sel && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <CompanyLogo company={sel} size={32} />
              <div className="min-w-0">
                <Link href={`/companies/${sel.id}`} className="block truncate font-semibold hover:underline">
                  {sel.name}
                </Link>
                <div className="text-xs text-black/50">{sel.investor ? 'Investor' : 'Company'}</div>
              </div>
            </div>
            <div>
              <div className="label">{sel.investor ? 'Backed' : 'Backed or owned by'}</div>
              <ul className="mt-1 space-y-1">
                {neighbours(sel.id).map(({ other, link }) => (
                  <li key={other.id + link.kind}>
                    <button type="button" className="hover:underline" onClick={() => recenter(other.id)}>
                      {other.name}
                    </button>
                    <span className="text-xs text-black/40">
                      {' '}
                      {link.kind === 'investor' ? link.rounds.join(', ') || 'investor' : link.kind}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            {!sel.investor && coInvested(sel.id).length > 0 && (
              <div>
                <div className="label">Shares investors with</div>
                <ul className="mt-1 space-y-1">
                  {coInvested(sel.id)
                    .slice(0, 15)
                    .map(({ c, n }) => (
                      <li key={c.id}>
                        <button type="button" className="hover:underline" onClick={() => recenter(c.id)}>
                          {c.name}
                        </button>
                        <span className="text-xs text-black/40"> {n} shared</span>
                      </li>
                    ))}
                </ul>
              </div>
            )}
          </div>
        )}
        <div className="mt-5 space-y-2 border-t border-black/5 pt-4 text-black/60">
          {total > links.filter((l) => l.source === focus || l.target === focus).length && (
            <p className="text-xs">
              Showing the first {links.filter((l) => l.source === focus || l.target === focus).length} of{' '}
              {total.toLocaleString()} links for this node.
            </p>
          )}
          <p className="font-medium text-black/70">Most connected investors</p>
          <ul className="space-y-1">
            {top.map((n) => (
              <li key={n.id}>
                <button type="button" className="hover:underline" onClick={() => recenter(n.id)}>
                  {n.name}
                </button>{' '}
                <span className="text-black/40">{n.n.toLocaleString()} companies</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
