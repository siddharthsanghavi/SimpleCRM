-- 025: who invests in and owns whom.
--
-- One row per link between two companies: `source_id` (the investor, owner or
-- acquirer) and `target_id` (the company they back or own). Investment firms
-- are ordinary companies with type 'Investor / VC', so a firm's page, logo and
-- contacts work like any other company's. The web on /network draws these.
--
-- `parent_id` (023) stays the tree for sites and subsidiaries; an "owner" link
-- here is for stakes and acquisitions that are not a site of the parent.
--
-- Safe to re-run; mirror into supabase/schema.sql before the bootstrap marker.

create table if not exists company_relations (
  id          uuid primary key default uuid_generate_v4(),
  source_id   uuid not null references companies on delete cascade,
  target_id   uuid not null references companies on delete cascade,
  kind        text not null default 'investor' check (kind in ('investor', 'owner', 'acquirer')),
  round       text,          -- "Series B"
  round_date  date,
  amount      text,          -- as reported: "$580000000"
  source      text,          -- where the link came from: "Hunter", "manual"
  created_by  uuid references profiles on delete set null,
  created_at  timestamptz not null default now(),
  check (source_id <> target_id)
);
-- One link per pair, kind and round: re-enriching tops up, never duplicates.
create unique index if not exists company_relations_unique_idx
  on company_relations (source_id, target_id, kind, coalesce(round, ''));
create index if not exists company_relations_target_idx on company_relations (target_id);

alter table company_relations enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where tablename='company_relations' and policyname='company_relations_read') then
    create policy company_relations_read on company_relations for select using ((select has_access()));
  end if;
  if not exists (select 1 from pg_policies where tablename='company_relations' and policyname='company_relations_insert') then
    create policy company_relations_insert on company_relations for insert with check ((select is_member()));
  end if;
  if not exists (select 1 from pg_policies where tablename='company_relations' and policyname='company_relations_update') then
    create policy company_relations_update on company_relations for update
      using ((select is_member())) with check ((select is_member()));
  end if;
  if not exists (select 1 from pg_policies where tablename='company_relations' and policyname='company_relations_delete') then
    create policy company_relations_delete on company_relations for delete using ((select is_member()));
  end if;
end $$;

-- When a company was last enriched, so a sweep skips what it has already paid for.
alter table companies add column if not exists enriched_at timestamptz;
