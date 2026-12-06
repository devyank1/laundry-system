-- Células de domicílios em volta do endereço, para a mancha de moradias no mapa.
-- Devolve [lng, lat, domicílios] com 300 m de folga além do raio.
create or replace function public.study_cells(p_lat float8, p_lng float8, p_radius_m int)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(jsonb_agg(jsonb_build_array(
           round(st_x(geom::geometry)::numeric, 5),
           round(st_y(geom::geometry)::numeric, 5),
           houses + condo_houses + apartments + other)), '[]'::jsonb)
  from public.res_cells
  where st_dwithin(geom, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, least(p_radius_m, 1000) + 300);
$$;

revoke all on function public.study_cells(float8, float8, int) from public, anon, authenticated;
grant execute on function public.study_cells(float8, float8, int) to service_role;
