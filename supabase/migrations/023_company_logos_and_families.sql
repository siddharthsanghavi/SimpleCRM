-- 023: company logos by link, and parent companies.
--
-- `logo_url` is a link, never an upload: the image stays on whoever hosts it, so
-- it costs no Storage. Left empty, the app falls back to the website's icon.
--
-- `parent_id` makes companies a tree the same way `reports_to` makes contacts
-- one: Amazon above its fulfilment centres, a group above its plants. Deleting
-- a parent leaves the children standing, just without a parent.
--
-- Safe to re-run; mirror into supabase/schema.sql before the bootstrap marker.

alter table companies add column if not exists logo_url text;
alter table companies add column if not exists parent_id uuid references companies(id) on delete set null;
create index if not exists companies_parent_id_idx on companies (parent_id);

-- A company cannot be its own ancestor. Walk up from the new parent; meeting
-- ourselves means the move would close a loop.
create or replace function companies_parent_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  cursor_id uuid := new.parent_id;
  steps int := 0;
begin
  if new.parent_id is null then
    return new;
  end if;
  while cursor_id is not null loop
    if cursor_id = new.id then
      raise exception 'A company cannot sit under one of its own subsidiaries.';
    end if;
    steps := steps + 1;
    if steps > 50 then
      raise exception 'Company family is too deep.';
    end if;
    select parent_id into cursor_id from companies where id = cursor_id;
  end loop;
  return new;
end;
$$;

drop trigger if exists companies_parent_guard on companies;
create trigger companies_parent_guard
  before insert or update of parent_id on companies
  for each row execute function companies_parent_guard();
