import Link from 'next/link';
import { ClubDetailsForm } from '@/components/club-details-form';
import { RottingRulesForm } from '@/components/season-forms';
import { currentProfile } from '@/lib/supabase';
import { loadClubDetails, loadRottingRules } from '@/lib/settings';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const TABS = [
  { id: 'club', label: 'You' },
] as const;

type Tab = (typeof TABS)[number]['id'];

/**
 * Everything about the club rather than about a company: who is in it, what it
 * calls itself, and the letters it sends.
 *
 * Sections rather than separate pages, because each is a handful of fields
 * somebody visits twice a term — three entries in the rail for that would be
 * three destinations nobody remembers the difference between. The tab lives in
 * the querystring so a link to one section is a real link.
 */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  const active: Tab = (TABS.some((t) => t.id === tab) ? tab : 'club') as Tab;

  const me = await currentProfile();
  const isAdmin = me?.role === 'admin';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-black/55">
          Your details and time zone, and when a company counts as going cold.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/settings?tab=${t.id}`}
            className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
              active === t.id ? 'bg-ink text-white' : 'bg-black/[0.05] text-black/60 hover:bg-black/10'
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {active === 'club' && <ClubSection isAdmin={isAdmin} />}

    </div>
  );
}

async function ClubSection({ isAdmin }: { isAdmin: boolean }) {
  const [club, rotting] = await Promise.all([
    loadClubDetails(),
    loadRottingRules(),
  ]);
  const incomplete = [club.clubName, club.school].some((v) => v.startsWith('['));

  return (
    <>
    <section className="card p-5">
      <h2 className="text-sm font-semibold">Your details</h2>
      <p className="mt-1 text-sm text-black/55">
        Your headline, school or employer, and the time zone “today” is counted in.
      </p>

      {incomplete && (
        <p className="mt-2 text-sm text-warn">
          Some of these are still placeholders.
        </p>
      )}

      <ClubDetailsForm club={club} isAdmin={isAdmin} />

    </section>

    <section className="card mt-6 p-5">
      <h2 className="text-sm font-semibold">Going cold</h2>
      <p className="mt-1 text-sm text-black/55">
        How long a company may sit at each stage before the dashboard flags it. A week of silence
        after a first email is normal; a month mid-conversation is not, which is why these are per
        stage rather than one number.
      </p>

      <RottingRulesForm rules={rotting} isAdmin={isAdmin} />
    </section>
    </>
  );
}
