-- From one US state to anywhere.
-- Safe to re-run; mirrored into supabase/schema.sql for fresh projects.
--
--   1. country   -- a location gets a country; companies mirror them for filters
--   2. backfill  -- the Georgia sub-regions become region 'Georgia', country US
--   3. geocoding -- set_location_point stops deriving a Georgia-only area
--
-- `area` stays as a column but is no longer computed: it now just keeps the old
-- Georgia sub-region ("Metro Atlanta - North") a location was filed under, so
-- that detail is not thrown away. ez_area() is dropped.

-- ========================================================== 1. country

alter table company_locations add column if not exists country text;
create index if not exists company_locations_country_idx on company_locations (country);

alter table companies add column if not exists location_countries text[] not null default '{}';
create index if not exists companies_location_countries_idx on companies using gin (location_countries);

create or replace function refresh_company_places(p_company_id uuid)
returns void
language sql
security definer set search_path = public, pg_temp
as $$
  with places as (
    select coalesce(array_agg(distinct l.region order by l.region)
                    filter (where l.region is not null), '{}') as regions,
           coalesce(array_agg(distinct l.city order by l.city)
                    filter (where l.city is not null), '{}') as cities,
           coalesce(array_agg(distinct l.country order by l.country)
                    filter (where l.country is not null), '{}') as countries
    from company_locations l
    where l.company_id = p_company_id
  )
  update companies c
     set location_regions   = places.regions,
         location_cities    = places.cities,
         location_countries = places.countries
    from places
   where c.id = p_company_id
     and (c.location_regions   is distinct from places.regions
       or c.location_cities    is distinct from places.cities
       or c.location_countries is distinct from places.countries);
$$;

revoke execute on function refresh_company_places(uuid) from anon, authenticated, public;

-- The mirror column is bookkeeping, not an edit worth an audit line.
create or replace function audit_ignored_column(col text)
returns boolean
language sql
immutable
as $$
  select col in ('updated_at', 'last_touch_at', 'tier_rank', 'area', 'geo_precision',
                 'archived_at', 'latitude', 'longitude',
                 'location_regions', 'location_cities', 'location_countries');
$$;

-- ========================================================== 2. backfill

-- Every location on file came from the Georgia list. Only rows not yet given a
-- country are touched, so a re-run cannot clobber anything entered since.
-- Triggers are off for the rewrite: a thousand "edited location" lines in the
-- activity feed would bury everything real, and the place mirror is rebuilt
-- by hand straight after.
alter table company_locations disable trigger user;

update company_locations
   set area    = coalesce(region, area),
       region  = 'Georgia',
       country = 'United States'
 where country is null;

alter table company_locations enable trigger user;

select refresh_company_places(id) from companies;

-- ========================================================= 3. geocoding

create or replace function set_location_point(p_id uuid, p_lat double precision, p_lon double precision)
returns void
language plpgsql
security definer set search_path = public, pg_temp
as $$
begin
  update company_locations
     set latitude      = p_lat,
         longitude     = p_lon,
         geo_precision = 'address'
   where id = p_id;
end;
$$;

revoke execute on function set_location_point(uuid, double precision, double precision)
  from anon, authenticated, public;

drop function if exists ez_area(double precision, double precision);
