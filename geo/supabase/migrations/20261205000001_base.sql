-- Geolocalizador: base enxuta para o estudo de ponto.
-- Só agregados e estabelecimentos (LGPD): nenhum dado de pessoa.

create extension if not exists postgis with schema extensions;

-- Fonte declarada de cada número do estudo.
create table public.sources (
  id text primary key,
  name text not null,
  publisher text not null,
  url text not null,
  license text not null,
  ref_date date,
  loaded_at timestamptz
);

-- Municípios carregados e estatísticas usadas para comparar o raio com a cidade.
create table public.municipalities (
  code int primary key,
  name text not null,
  uf text not null,
  loaded_at timestamptz not null default now(),
  households int not null default 0,
  apartments int not null default 0,
  -- domicílios por célula ocupada: mediana e percentil 90 (referência da nota)
  cell_households_median real,
  cell_households_p90 real
);

-- Domicílios agregados em células de ~165 m (grade de 0,0015°).
-- geom = centróide dos domicílios da célula.
create table public.res_cells (
  municipality int not null references public.municipalities(code) on delete cascade,
  cell_id bigint not null,
  geom extensions.geography(point, 4326) not null,
  houses int not null default 0,
  condo_houses int not null default 0,
  apartments int not null default 0,
  other int not null default 0,
  pop_est real not null default 0,
  primary key (municipality, cell_id)
);
create index res_cells_geom on public.res_cells using gist (geom);

-- Estabelecimentos de interesse (concorrentes, ensino, saúde).
create table public.places (
  id bigserial primary key,
  municipality int references public.municipalities(code) on delete cascade,
  kind text not null check (kind in ('lavanderia', 'ensino', 'saude', 'superior')),
  name text,
  geom extensions.geography(point, 4326) not null,
  source_id text not null references public.sources(id),
  external_id text,
  extra jsonb not null default '{}'::jsonb
);
create index places_geom on public.places using gist (geom);
create index places_municipality on public.places (municipality, source_id);

-- Correção do vendedor sobre um concorrente (chave = nome normalizado + posição).
create table public.competitor_feedback (
  place_key text primary key,
  verdict text not null check (verdict in ('nao_existe', 'direto', 'indireto', 'industrial')),
  updated_at timestamptz not null default now()
);

-- Cache de APIs externas (OSM, TomTom, Google, geocodificação).
create table public.api_cache (
  key text primary key,
  payload jsonb not null,
  expires_at timestamptz not null
);

alter table public.sources enable row level security;
alter table public.municipalities enable row level security;
alter table public.res_cells enable row level security;
alter table public.places enable row level security;
alter table public.competitor_feedback enable row level security;
alter table public.api_cache enable row level security;

-- Tudo no raio de um ponto: soma das células e estabelecimentos com distância.
-- nearest_km: distância até a célula mais próxima (sem dados perto = cidade não carregada).
create or replace function public.study_area(p_lat float8, p_lng float8, p_radius_m int)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  with pt as (
    select st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography as g
  ),
  cells as (
    select c.* from public.res_cells c, pt where st_dwithin(c.geom, pt.g, p_radius_m)
  ),
  near as (
    select c.municipality, st_distance(c.geom, pt.g) as d
    from public.res_cells c, pt
    order by c.geom <-> pt.g
    limit 1
  )
  select jsonb_build_object(
    'households', coalesce((select sum(houses + condo_houses + apartments + other) from cells), 0),
    'houses', coalesce((select sum(houses + condo_houses) from cells), 0),
    'apartments', coalesce((select sum(apartments) from cells), 0),
    'pop_est', coalesce((select round(sum(pop_est)) from cells), 0),
    'cells', (select count(*) from cells),
    'municipalities', coalesce((select jsonb_agg(distinct municipality) from cells), '[]'::jsonb),
    'nearest_municipality', (select municipality from near),
    'nearest_km', (select round((d / 1000)::numeric, 2) from near),
    'places', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'name', p.name, 'source_id', p.source_id,
        'external_id', p.external_id, 'extra', p.extra,
        'lat', st_y(p.geom::geometry), 'lng', st_x(p.geom::geometry),
        'dist_m', round(st_distance(p.geom, pt.g))
      ) order by st_distance(p.geom, pt.g))
      from public.places p, pt
      where st_dwithin(p.geom, pt.g, p_radius_m)
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.study_area(float8, float8, int) from public, anon, authenticated;
grant execute on function public.study_area(float8, float8, int) to service_role;
