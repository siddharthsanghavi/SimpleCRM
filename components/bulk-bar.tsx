'use client';

import { useEffect, useState } from 'react';
import { STATUS_LABELS, STATUSES } from '@/lib/types';

/**
 * Sticky bar for acting on checked companies.
 *
 * The checkboxes live in the surrounding <form>, so both buttons are ordinary
 * submits and everything works without JavaScript. This component only adds the
 * niceties: a live count, select-all, and hiding itself when nothing is picked.
 */
export function BulkBar({
  formId,
  isAdmin,
  archived = false,
}: {
  formId: string;
  /** Admins delete outright; everyone else files a request an admin decides. */
  isAdmin: boolean;
  /** Viewing the archive, where the useful bulk action is putting things back. */
  archived?: boolean;
}) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;

    const recount = () =>
      setCount(form.querySelectorAll<HTMLInputElement>('input[name="ids"]:checked').length);

    form.addEventListener('change', recount);
    recount();
    return () => form.removeEventListener('change', recount);
  }, [formId]);

  const setAll = (checked: boolean) => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    form
      .querySelectorAll<HTMLInputElement>('input[name="ids"]')
      .forEach((box) => (box.checked = checked));
    form.dispatchEvent(new Event('change', { bubbles: true }));
  };

  return (
    <div
      className={`sticky bottom-4 z-10 transition ${
        count === 0 ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="card flex flex-wrap items-center gap-2 border-black/15 p-3 shadow-lg">
        <span className="text-sm font-medium">
          {count} selected
        </span>

        <button
          type="button"
          onClick={() => setAll(false)}
          className="text-xs text-black/45 hover:text-ink"
        >
          Clear
        </button>

        <span className="mx-1 h-5 w-px bg-black/10" />

        <select name="status" defaultValue="contacted" aria-label="Set status" className="field w-40 py-1.5">
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <button name="op" value="status" className="btn-ghost py-1.5">
          Set status
        </button>

        <span className="mx-1 h-5 w-px bg-black/10" />

        {/* Reversible, and the thing a committee does to eighty rows at the end
            of a season — so it sits with the ordinary operations rather than
            beside the destructive one. */}
        <button
          name="op"
          value={archived ? 'restore' : 'archive'}
          className="btn-ghost py-1.5"
        >
          {archived ? 'Restore' : 'Archive'}
        </button>

        {/* Last, and set apart: everything else here is reversible and this is
            not. The count is in the prompt because "delete 40 companies" is a
            different decision from "delete 1". */}
        <span className="mx-1 h-5 w-px bg-black/10" />

        {isAdmin ? (
          <button
            name="op"
            value="delete"
            className="btn-ghost py-1.5 text-danger hover:bg-danger/10"
            onClick={(e) => {
              const many = count === 1 ? '1 company' : `${count} companies`;
              const ok = window.confirm(
                `Delete ${many}, along with their contacts, activity and tasks?\n\nThis cannot be undone.`,
              );
              if (!ok) e.preventDefault();
            }}
          >
            Delete
          </button>
        ) : (
          <>
            <input
              name="reason"
              placeholder="Why (optional)"
              aria-label="Reason for deletion"
              className="field w-40 py-1.5"
            />
            <button name="op" value="request-delete" className="btn-ghost py-1.5">
              Request deletion
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Select-all control, rendered in the list header. */
export function SelectAll({ formId }: { formId: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        const form = document.getElementById(formId) as HTMLFormElement | null;
        if (!form) return;
        const boxes = form.querySelectorAll<HTMLInputElement>('input[name="ids"]');
        const allChecked = [...boxes].every((b) => b.checked);
        boxes.forEach((b) => (b.checked = !allChecked));
        form.dispatchEvent(new Event('change', { bubbles: true }));
      }}
      className="text-xs text-black/45 hover:text-ink"
    >
      Select all on page
    </button>
  );
}
