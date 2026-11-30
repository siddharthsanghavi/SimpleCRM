-- 027: answer list questions in the database instead of shipping whole tables.
--
-- With 50,000+ companies, filling a dropdown by reading every row (in pages of
-- 1,000) cost ~150 requests per page view. Each function here returns only the
-- answer. All are SECURITY INVOKER, so row-level security still applies to the
-- caller exactly as a direct select would.
--
-- Safe to re-run; mirror into supabase/schema.sql before the bootstrap marker.

-- Distinct values for the Companies and Map filter menus.
create or replace function company_facets()
returns jsonb
language sql stable security invoker set search_path = public
as $$
  select jsonb_build_object(
    'types', coalesce((select jsonb_agg(t order by t) from (select distinct type t from companies where type is not null) x), '[]'),
    'regions', coalesce((select jsonb_agg(r order by r) from (select distinct region r from company_locations where region is not null) x), '[]'),
    'countries', coalesce((select jsonb_agg(c order by c) from (select distinct country c from company_locations where country is not null) x), '[]')
  );
$$;

-- The cities with the most located companies, for Discover's suggestions.
create or replace function top_cities(p_country text, p_limit int default 40)
returns table (city text, region text, n bigint)
language sql stable security invoker set search_path = public
as $$
  select city, region, count(*) n
  from company_locations
  where country = p_country and city is not null and region is not null
  group by city, region
  order by n desc
  limit p_limit;
$$;

-- Which of a batch of candidate companies the CRM already has, matched by the
-- first label of the website domain or by name without bracketed site notes.
-- Callers do the exact comparison on the few rows that come back.
create or replace function company_candidates(p_stems text[], p_names text[])
returns table (name text, website text)
language sql stable security invoker set search_path = public
as $$
  select c.name, c.website
  from companies c
  where (c.website is not null
         and split_part(regexp_replace(lower(c.website), '^(https?://)?(www\.)?', ''), '.', 1) = any (p_stems))
     or lower(trim(regexp_replace(c.name, '\s*\(.*?\)', '', 'g'))) = any (p_names)
  limit 5000;
$$;

grant execute on function company_facets() to authenticated;
grant execute on function top_cities(text, int) to authenticated;
grant execute on function company_candidates(text[], text[]) to authenticated;
