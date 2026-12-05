-- Cidade digitada de forma curta ("Rio Preto") também acha o município.
create index municipalities_name_trgm on public.municipalities using gin (name_norm extensions.gin_trgm_ops);

create or replace function public.geocode_cnefe(p_city text, p_uf text, p_street text, p_number int)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  -- Nome exato; senão, nome parecido só se um único município bater (não chuta).
  with candidates as (
    select code, name, uf, name_norm = p_city as exact
    from public.municipalities
    where (p_uf is null or uf = p_uf)
      and (name_norm = p_city or word_similarity(p_city, name_norm) >= 0.8)
  ),
  city as (
    select code, name, uf from candidates
    where exact or (not exists (select 1 from candidates where exact) and (select count(*) from candidates) = 1)
    order by code
    limit 1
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
