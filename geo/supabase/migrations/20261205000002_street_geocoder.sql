-- Geocodificador pelo CNEFE: um ponto por rua a cada 10 números.
-- Endereços são públicos (IBGE) e não identificam pessoas: só rua, número e coordenada.

create extension if not exists pg_trgm with schema extensions;

alter table public.municipalities add column name_norm text;
update public.municipalities set name_norm = lower(name);
alter table public.municipalities alter column name_norm set not null;
create index municipalities_name_norm on public.municipalities (name_norm);

create table public.street_points (
  municipality int not null references public.municipalities(code) on delete cascade,
  street text not null,       -- título + nome, normalizado (sem acento, minúsculo)
  street_label text not null, -- como no CNEFE: "AVENIDA PRESIDENTE CASTELO BRANCO"
  number int not null,
  geom extensions.geography(point, 4326) not null,
  primary key (municipality, street, number)
);
create index street_points_trgm on public.street_points using gin (street extensions.gin_trgm_ops);
alter table public.street_points enable row level security;

-- Melhor rua parecida no município e o número mais próximo.
create or replace function public.geocode_cnefe(p_city text, p_uf text, p_street text, p_number int)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  with city as (
    select code, name, uf from public.municipalities
    where name_norm = p_city and (p_uf is null or uf = p_uf)
    order by code limit 1
  ),
  street as (
    select s.street, s.street_label, word_similarity(p_street, s.street) as sim
    from public.street_points s, city
    where s.municipality = city.code and p_street <% s.street
    group by s.street, s.street_label
    order by sim desc, length(s.street) asc
    limit 1
  ),
  point as (
    select s.number, s.geom
    from public.street_points s, city, street
    where s.municipality = city.code and s.street = street.street
    order by abs(s.number - coalesce(p_number, 0)) asc
    limit 1
  )
  select case when (select code from city) is null then jsonb_build_object('status', 'cidade_sem_dados')
              when (select street from street) is null then jsonb_build_object('status', 'rua_nao_encontrada')
         else jsonb_build_object(
           'status', 'ok',
           'lat', (select st_y(geom::geometry) from point),
           'lng', (select st_x(geom::geometry) from point),
           'number', (select number from point),
           'street', (select street_label from street),
           'similarity', (select round(sim::numeric, 2) from street),
           'municipality', (select code from city),
           'city', (select name from city),
           'uf', (select uf from city))
         end;
$$;

revoke all on function public.geocode_cnefe(text, text, text, int) from public, anon, authenticated;
grant execute on function public.geocode_cnefe(text, text, text, int) to service_role;
