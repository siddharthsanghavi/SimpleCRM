'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setContactPlacement } from '@/app/actions';
import {
  DEAL_ROLE_LABELS,
  DEAL_ROLE_STYLES,
  buildOrgTree,
  contactName,
  type Contact,
  type OrgNode,
} from '@/lib/types';

type Person = Pick<Contact, 'id' | 'first_name' | 'last_name' | 'title' | 'email' | 'reports_to' | 'division' | 'deal_role'>;

/**
 * The same reporting lines as ContactTree, drawn as a top-down chart with boxes
 * and connectors, and edited by dragging: drop a person on their manager, or on
 * the strip at the top to make them top level. It opens full-screen because a
 * chart needs width the company sidebar does not have.
 */
export function OrgChart({
  contacts: initial,
  companyId,
  companyName,
  writable = true,
}: {
  contacts: Person[];
  companyId: string;
  companyName: string;
  writable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Moves show at once; the server catches up behind them.
  const [contacts, setContacts] = useState(initial);
  useEffect(() => setContacts(initial), [initial]);
  const [dragging, setDragging] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const router = useRouter();

  // Everyone under `id`, including `id`: none of them can become its manager.
  const subtree = (id: string) => {
    const out = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of contacts) {
        if (c.reports_to && out.has(c.reports_to) && !out.has(c.id)) {
          out.add(c.id);
          grew = true;
        }
      }
    }
    return out;
  };
  const blocked = dragging ? subtree(dragging) : new Set<string>();

  const move = (id: string, managerId: string | null) => {
    const person = contacts.find((c) => c.id === id);
    if (!person || person.reports_to === managerId) return;
    // Joining a manager means joining their division; going top level keeps yours.
    const division = managerId
      ? (contacts.find((c) => c.id === managerId)?.division ?? null)
      : person.division;
    setContacts((list) =>
      list.map((c) => (c.id === id ? { ...c, reports_to: managerId, division } : c)),
    );
    const fd = new FormData();
    fd.set('id', id);
    fd.set('company_id', companyId);
    fd.set('reports_to', managerId ?? '');
    fd.set('division', division ?? '');
    setError(null);
    start(async () => {
      const r = await setContactPlacement(fd);
      if (r && 'error' in r && r.error) {
        setError(r.error);
        setContacts(initial);
      } else {
        router.refresh();
      }
    });
  };

  const drag = { writable, dragging, blocked, setDragging, move };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (contacts.length === 0) return null;

  // One root per division, so each division reads as its own small tree.
  const divisions = new Map<string, Person[]>();
  for (const c of contacts) {
    const d = c.division?.trim() || '';
    divisions.set(d, [...(divisions.get(d) ?? []), c]);
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-ghost py-1 text-xs">
        Tree chart
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${companyName} contact map`}
          className="fixed inset-0 z-50 flex flex-col bg-paper"
        >
          <div className="flex items-center justify-between border-b border-black/10 px-5 py-3">
            <h2 className="text-sm font-semibold">{companyName} — contact map</h2>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost py-1 text-xs">
              Close
            </button>
          </div>
          {writable && (
            <div
              onDragOver={(e) => dragging && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging) move(dragging, null);
                setDragging(null);
              }}
              className={`mx-5 mt-3 rounded-lg border border-dashed px-4 py-2 text-center text-xs transition ${
                dragging ? 'border-ink/40 bg-black/[0.04] text-black/70' : 'border-black/15 text-black/40'
              }`}
            >
              {dragging
                ? 'Drop here to make them top of the tree'
                : 'Drag a person onto their manager to draw a reporting line.'}
              {error && <span className="ml-2 text-danger">{error}</span>}
            </div>
          )}
          <div className="flex-1 overflow-auto p-8">
            <div className="flex min-w-max flex-col items-center gap-10">
              {[...divisions].map(([division, members]) => (
                <section key={division} className="flex flex-col items-center">
                  {division && (
                    <div className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-black/40">
                      {division}
                    </div>
                  )}
                  <ul className="org-tree">
                    {buildOrgTree(members).map((n) => (
                      <Node key={n.contact.id} node={n} drag={drag} />
                    ))}
                  </ul>
                </section>
              ))}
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
  move: (id: string, managerId: string | null) => void;
};

function Node({ node, drag }: { node: OrgNode<Person>; drag: Drag }) {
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
        className={`card inline-block w-48 px-3 py-2 text-left text-sm transition ${
          drag.writable ? 'cursor-grab active:cursor-grabbing' : ''
        } ${drag.dragging === c.id ? 'opacity-40' : ''} ${
          over ? 'ring-2 ring-ink/50' : ''
        } ${drag.dragging && !canTake && drag.dragging !== c.id ? 'opacity-60' : ''}`}
      >
        <div className="truncate font-medium">{contactName(c)}</div>
        {c.title && <div className="truncate text-xs text-black/50">{c.title}</div>}
        {c.deal_role && (
          <span className={`chip mt-1 text-[10.5px] ${DEAL_ROLE_STYLES[c.deal_role]}`}>
            {DEAL_ROLE_LABELS[c.deal_role]}
          </span>
        )}
        {c.email && (
          <a href={`mailto:${c.email}`} className="block truncate text-[11px] text-black/45 underline">
            {c.email}
          </a>
        )}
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
