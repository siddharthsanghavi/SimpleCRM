'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { searchCompanies, setCompanyParent } from '@/app/actions';
import { buildOrgTree, type OrgNode } from '@/lib/types';
import { CompanyLogo } from '@/components/company-logo';

export type FamilyMember = {
  id: string;
  name: string;
  parent_id: string | null;
  type: string | null;
  website: string | null;
  logo_url: string | null;
};

type Row = FamilyMember & { reports_to: string | null };

/**
 * A company's parent and subsidiaries, drawn and edited like the contact tree
 * chart: drag a company onto its parent, onto the strip to take it out of the
 * family, or search for one to bring in. It reuses the `.org-tree` connectors.
 */
export function CompanyFamily({
  family: initial,
  currentId,
  companyName,
  writable = true,
}: {
  family: FamilyMember[];
  currentId: string;
  companyName: string;
  writable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [family, setFamily] = useState(initial);
  useEffect(() => setFamily(initial), [initial]);
  const [dragging, setDragging] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ id: string; name: string; parent_id: string | null }[]>([]);
  const [, start] = useTransition();
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (query.trim().length < 2) return setHits([]);
    const t = setTimeout(() => searchCompanies(query).then(setHits), 250);
    return () => clearTimeout(t);
  }, [query]);

  // Everything under `id`, including `id`: none of them can become its parent.
  const subtree = (id: string) => {
    const out = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of family) {
        if (c.parent_id && out.has(c.parent_id) && !out.has(c.id)) {
          out.add(c.id);
          grew = true;
        }
      }
    }
    return out;
  };
  const blocked = dragging ? subtree(dragging) : new Set<string>();

  const save = (id: string, parentId: string | null, after?: () => void) => {
    const fd = new FormData();
    fd.set('id', id);
    fd.set('parent_id', parentId ?? '');
    fd.set('from', currentId);
    setError(null);
    start(async () => {
      const r = await setCompanyParent(fd);
      if (r && 'error' in r && r.error) {
        setError(r.error);
        setFamily(initial);
      } else {
        after?.();
        router.refresh();
      }
    });
  };

  const move = (id: string, parentId: string | null) => {
    const c = family.find((f) => f.id === id);
    if (!c || c.parent_id === parentId) return;
    setFamily((list) => list.map((f) => (f.id === id ? { ...f, parent_id: parentId } : f)));
    save(id, parentId);
  };

  // Brought in from search: hang it under the company you are looking at.
  const add = (hit: { id: string; name: string }) => {
    if (family.some((f) => f.id === hit.id)) return;
    setFamily((list) => [
      ...list,
      { id: hit.id, name: hit.name, parent_id: currentId, type: null, website: null, logo_url: null },
    ]);
    setQuery('');
    setHits([]);
    save(hit.id, currentId);
  };

  const rows: Row[] = family.map((f) => ({ ...f, reports_to: f.parent_id }));
  const drag = { writable, dragging, blocked, setDragging, move, currentId };
  const size = family.length;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-ghost py-1 text-xs">
        {size > 1 ? `Company family (${size})` : 'Company family'}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${companyName} company family`}
          className="fixed inset-0 z-50 flex flex-col bg-paper"
        >
          <div className="flex items-center justify-between border-b border-black/10 px-5 py-3">
            <h2 className="text-sm font-semibold">{companyName} — company family</h2>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost py-1 text-xs">
              Close
            </button>
          </div>

          {writable && (
            <div className="mx-5 mt-3 flex flex-wrap items-start gap-3">
              <div
                onDragOver={(e) => dragging && e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragging) move(dragging, null);
                  setDragging(null);
                }}
                className={`min-w-64 flex-1 rounded-lg border border-dashed px-4 py-2 text-center text-xs transition ${
                  dragging ? 'border-ink/40 bg-black/[0.04] text-black/70' : 'border-black/15 text-black/40'
                }`}
              >
                {dragging
                  ? 'Drop here to take it out from under its parent'
                  : 'Drag a company onto its parent to file it as a subsidiary or site.'}
                {error && <span className="ml-2 text-danger">{error}</span>}
              </div>
              <div className="relative w-72">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Add a subsidiary of ${companyName}…`}
                  className="field py-1.5 text-sm"
                />
                {hits.length > 0 && (
                  <ul className="card absolute inset-x-0 top-full z-10 mt-1 max-h-72 overflow-auto p-1 text-sm">
                    {hits
                      .filter((h) => !family.some((f) => f.id === h.id))
                      .map((h) => (
                        <li key={h.id}>
                          <button
                            type="button"
                            onClick={() => add(h)}
                            className="block w-full truncate rounded px-2 py-1.5 text-left hover:bg-black/[0.05]"
                          >
                            {h.name}
                            {h.parent_id && <span className="ml-1 text-xs text-black/40">(moves it)</span>}
                          </button>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          <div className="flex-1 overflow-auto p-8">
            <div className="flex min-w-max justify-center">
              <ul className="org-tree">
                {buildOrgTree(rows).map((n) => (
                  <Node key={n.contact.id} node={n} drag={drag} />
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

type Drag = {
  writable: boolean;
  dragging: string | null;
  blocked: Set<string>;
  setDragging: (id: string | null) => void;
  move: (id: string, parentId: string | null) => void;
  currentId: string;
};

function Node({ node, drag }: { node: OrgNode<Row>; drag: Drag }) {
  const c = node.contact;
  const [over, setOver] = useState(false);
  const canTake = drag.dragging !== null && !drag.blocked.has(c.id);
  return (
    <li>
      <div
        draggable={drag.writable}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          drag.setDragging(c.id);
        }}
        onDragEnd={() => drag.setDragging(null)}
        onDragOver={(e) => {
          if (!canTake) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (drag.dragging && canTake) drag.move(drag.dragging, c.id);
          drag.setDragging(null);
        }}
        className={`card inline-flex w-56 items-center gap-2 px-3 py-2 text-left text-sm transition ${
          drag.writable ? 'cursor-grab active:cursor-grabbing' : ''
        } ${c.id === drag.currentId ? 'ring-2 ring-ink/30' : ''} ${
          drag.dragging === c.id ? 'opacity-40' : ''
        } ${over ? 'ring-2 ring-ink/60' : ''} ${
          drag.dragging && !canTake && drag.dragging !== c.id ? 'opacity-60' : ''
        }`}
      >
        <CompanyLogo company={c} size={28} />
        <div className="min-w-0">
          <Link href={`/companies/${c.id}`} className="block truncate font-medium hover:underline">
            {c.name}
          </Link>
          {c.type && <div className="truncate text-xs text-black/50">{c.type}</div>}
        </div>
      </div>
      {node.reports.length > 0 && (
        <ul>
          {node.reports.map((r) => (
            <Node key={r.contact.id} node={r} drag={drag} />
          ))}
        </ul>
      )}
    </li>
  );
}
