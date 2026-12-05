-- Limite diário de estudos por cliente do geo (empresa ou admin do app).
create table public.study_usage (
  client text not null,
  day date not null default (now() at time zone 'America/Sao_Paulo')::date,
  count int not null default 0,
  primary key (client, day)
);
alter table public.study_usage enable row level security;

-- Soma 1 e diz se ainda cabe no limite (atômico).
create or replace function public.take_study_quota(p_client text, p_limit int)
returns boolean
language sql
volatile
security definer
set search_path = public
as $$
  insert into public.study_usage as u (client, day, count)
  values (p_client, (now() at time zone 'America/Sao_Paulo')::date, 1)
  on conflict (client, day) do update set count = u.count + 1
  returning count <= p_limit;
$$;

revoke all on function public.take_study_quota(text, int) from public, anon, authenticated;
grant execute on function public.take_study_quota(text, int) to service_role;
