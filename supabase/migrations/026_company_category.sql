-- 026: what kind of organization a row is.
--
-- Investment firms, universities, nonprofits and agencies stay in `companies`
-- (they have sites, logos, contacts and funding links like anyone else), but
-- each row now says which it is, so the Companies list can show employers only
-- and Investors / Nonprofits get their own tabs.
--
-- Backfill is a best guess from `type` and the name; fix any row by hand.
-- Safe to re-run; mirror into supabase/schema.sql before the bootstrap marker.

alter table companies add column if not exists category text not null default 'company';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'companies_category_check') then
    alter table companies add constraint companies_category_check
      check (category in ('company', 'investor', 'nonprofit', 'university', 'government'));
  end if;
end $$;
create index if not exists companies_category_idx on companies (category);

update companies set category = 'investor'
where category = 'company' and type = 'Investor / VC';

update companies set category = 'university'
where category = 'company'
  and name ~* '\y(university|college|institute of technology|polytechnic)\y';

update companies set category = 'government'
where category = 'company'
  and name ~* '\y(department of|office of|agency|administration|authority|commission|national laboratory|air force|army|navy|nasa|naval|depot)\y'
  and name !~* '\y(llc|inc|ltd)\y';

update companies set category = 'nonprofit'
where category = 'company'
  and name ~* '\y(foundation|nonprofit|non-profit|society|association|coalition|council|institute)\y';
