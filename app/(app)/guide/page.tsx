import Link from 'next/link';
import { serverClient } from '@/lib/supabase';
import { CHANGELOG, LAST_UPDATED } from '@/lib/changelog';
import {
  STATUS_DOTS,
  STATUS_LABELS,
  STATUSES,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function GuidePage() {
  const supabase = await serverClient();

  // Live numbers, so the guide describes your data rather than an example.
  const [{ count: companies }, { count: contacts }] = await Promise.all([
    supabase.from('companies').select('id', { count: 'exact', head: true }),
    supabase.from('contacts').select('id', { count: 'exact', head: true }),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">How to use this CRM</h1>
        <p className="mt-1 text-sm text-black/55">
          A short tour. Last updated {new Date(LAST_UPDATED + 'T00:00:00').toLocaleDateString()}.
        </p>
      </div>

      <section className="card p-6">
        <h2 className="text-sm font-semibold">The idea</h2>
        <p className="mt-2 text-sm leading-relaxed text-black/70">
          A <strong>company</strong> is a relationship: a partner, a sponsor, an investor, a place
          you know people. Each one moves through stages, and every touch is logged against it. You
          have <strong>{(companies ?? 0).toLocaleString()}</strong> companies and{' '}
          <strong>{(contacts ?? 0).toLocaleString()}</strong> contacts.
        </p>
      </section>

      <section className="card p-6">
        <h2 className="text-sm font-semibold">A good weekly routine</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-black/70">
          <li>
            Open the <GuideLink href="/">Dashboard</GuideLink>: what is coming up, what is overdue, and
            which relationships are going cold.
          </li>
          <li>
            Clear <GuideLink href="/tasks">Tasks</GuideLink>: send the note, make the call, or move the
            company on if you have heard back.
          </li>
          <li>
            Move companies along the <GuideLink href="/pipeline">Pipeline</GuideLink> as replies come
            in, and put tours and meetings on the <GuideLink href="/calendar">Calendar</GuideLink>.
          </li>
          <li>
            After any call or email, log it on the company page and set the next step before you
            close the tab.
          </li>
        </ol>
      </section>

      <section className="card p-6">
        <h2 className="text-sm font-semibold">Company stages</h2>
        <ul className="mt-3 grid gap-2 text-sm text-black/70 sm:grid-cols-2">
          {STATUSES.map((s) => (
            <li key={s} className="flex items-center gap-2">
              <span aria-hidden className={`h-2 w-2 rounded-full ${STATUS_DOTS[s]}`} />
              {STATUS_LABELS[s]}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm leading-relaxed text-black/70">
          Settings decides how long a company may sit at each stage before the dashboard calls it
          going cold. On <GuideLink href="/companies">Companies</GuideLink>, filter by interest, type,
          size or country, and save the filters you use often as views.
        </p>
      </section>

      <section className="card p-6">
        <h2 className="text-sm font-semibold">Contacts</h2>
        <p className="mt-2 text-sm leading-relaxed text-black/70">
          Mark people as Champion, Decision-maker, Technical contact or Gatekeeper, and use{' '}
          <strong>Place</strong> to set who reports to whom. <strong>Tree chart</strong> on a company
          page draws that as an org chart.
        </p>
      </section>

      <section className="card p-6">
        <h2 className="text-sm font-semibold">Getting data in and out</h2>
        <p className="mt-2 text-sm leading-relaxed text-black/70">
          <GuideLink href="/import">Import / Export</GuideLink> takes CSV or Excel files of companies
          or contacts and warns about likely duplicates before adding anything. Export downloads
          everything. The <GuideLink href="/map">Map</GuideLink> places every
          location worldwide; the street-address lookup on Import / Export sharpens the pins.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">What&apos;s new</h2>
        <ul className="space-y-3">
          {CHANGELOG.slice(0, 4).map((c, i) => (
            <li key={i} className="card p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold">{c.title}</h3>
                <span className="text-xs text-black/40">
                  {new Date(c.date + 'T00:00:00').toLocaleDateString()}
                </span>
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-black/65">
                {c.notes.map((n, j) => (
                  <li key={j}>{n}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function GuideLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="font-medium underline underline-offset-2 hover:text-ink">
      {children}
    </Link>
  );
}
