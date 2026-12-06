-- Cidades carregadas sob demanda e esquecidas quando ninguém usa.
-- status: loading (carga pedida), ready (pronta), failed (carga falhou).

alter table public.municipalities
  add column status text not null default 'ready' check (status in ('loading', 'ready', 'failed')),
  add column requested_at timestamptz,
  add column last_used_at timestamptz not null default now();

-- Pede a carga de uma cidade. Devolve true quando quem chamou deve disparar
-- o carregador (evita disparo duplo; carga parada há 15 min pode ser repetida).
create or replace function public.request_city_load(p_code int, p_name text, p_uf text)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  dispatch boolean;
begin
  insert into public.municipalities (code, name, uf, status, requested_at, last_used_at)
  values (p_code, p_name, p_uf, 'loading', now(), now())
  on conflict (code) do nothing;
  if found then
    return true;
  end if;

  update public.municipalities
     set status = 'loading', requested_at = now(), last_used_at = now()
   where code = p_code
     and (status = 'failed' or (status = 'loading' and (requested_at is null or requested_at < now() - interval '15 minutes')))
  returning true into dispatch;
  return coalesce(dispatch, false);
end;
$$;

-- Marca a cidade como usada agora (adia o esquecimento).
create or replace function public.touch_city(p_code int)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.municipalities set last_used_at = now() where code = p_code;
$$;

-- Apaga as cidades sem estudo há p_days dias (células e lugares vão junto).
create or replace function public.evict_stale_cities(p_days int)
returns setof int
language sql
volatile
security definer
set search_path = public
as $$
  delete from public.municipalities
   where status <> 'loading' and last_used_at < now() - make_interval(days => p_days)
  returning code;
$$;

revoke all on function public.request_city_load(int, text, text) from public, anon, authenticated;
revoke all on function public.touch_city(int) from public, anon, authenticated;
revoke all on function public.evict_stale_cities(int) from public, anon, authenticated;
grant execute on function public.request_city_load(int, text, text) to service_role;
grant execute on function public.touch_city(int) to service_role;
grant execute on function public.evict_stale_cities(int) to service_role;
