'use client';

import { useActionState } from 'react';
import { reassignMember, saveRottingRules } from '@/app/actions';
import {
  ROTTING_DEFAULTS,
  STATUSES,
  STATUS_LABELS,
  type Profile,
  type RottingRules,
} from '@/lib/types';

type State = { error?: string; ok?: boolean; companies?: number; tasks?: number } | null;

/**
 * How long each stage may sit untouched before a company is flagged.
 *
 * One number for everything was too blunt: a week in "contacted" is fine, a
 * month in "in conversation" means the conversation stopped. Leaving a stage
 * blank means it never goes cold, which is right for Prospect — nobody has
 * promised a prospect anything.
 */
export function RottingRulesForm({ rules, isAdmin }: { rules: RottingRules; isAdmin: boolean }) {
  const [state, action, pending] = useActionState<State, FormData>(
    async (_prev, formData) => (await saveRottingRules(formData)) ?? null,
    null,
  );

  return (
    <form action={action} className="mt-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {STATUSES.map((status) => (
          <label key={status} className="block text-xs text-black/45">
            {STATUS_LABELS[status]}
            <input
              name={status}
              type="number"
              min={0}
              defaultValue={rules[status] ?? ''}
              placeholder={ROTTING_DEFAULTS[status] ? String(ROTTING_DEFAULTS[status]) : 'never'}
              disabled={!isAdmin}
              className="field mt-1 disabled:opacity-60"
            />
          </label>
        ))}
      </div>

      <p className="text-xs text-black/40">
        Days without a logged touch. Leave one blank and companies at that stage are never flagged.
      </p>

      {isAdmin ? (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={pending}>
            {pending ? 'Saving…' : 'Save rules'}
          </button>
          {state?.ok && <span className="text-sm text-success">Saved.</span>}
          {state?.error && <span className="text-sm text-danger">{state.error}</span>}
        </div>
      ) : (
        <p className="text-xs text-black/45">Only admins can change the going-cold rules.</p>
      )}
    </form>
  );
}
