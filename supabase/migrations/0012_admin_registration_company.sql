-- Dados básicos de quem usa o app: nome, cargo (texto livre) e a empresa à
-- qual a conta está ligada (pelo convite). Admins também fazem o cadastro.

create or replace function public.complete_registration(
  p_full_name text, p_cpf text, p_phone text, p_job_title text, p_photo_path text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_phone text;
  v_constraint text;
begin
  perform public.require_current_session();
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null or me.role not in ('admin', 'empresa') or me.registration_completed_at is not null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if coalesce(btrim(p_full_name), '') = '' or coalesce(btrim(p_job_title), '') = ''
     or coalesce(p_photo_path, '') <> auth.uid()::text || '/photo'
     or not public.photo_uploaded(p_photo_path) then
    raise exception 'missing_field' using errcode = '22023';
  end if;
  if not public.is_valid_cpf(p_cpf) then
    raise exception 'invalid_cpf' using errcode = '22023';
  end if;
  v_phone := public.normalize_phone(p_phone);
  if v_phone is null then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;
  begin
    update public.profiles set
      full_name = btrim(p_full_name),
      cpf = regexp_replace(p_cpf, '[^0-9]', '', 'g'),
      phone = v_phone,
      job_title = btrim(p_job_title),
      photo_path = p_photo_path,
      registration_completed_at = now()
    where id = me.id;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    return public.reject_duplicate(me.id, v_constraint);
  end;
  return 'ok';
end;
$$;

-- Telefone, cargo e foto: admin também edita os próprios.
create or replace function public.update_my_contact(p_phone text, p_job_title text, p_photo_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_phone text;
  v_constraint text;
begin
  perform public.require_current_session();
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null or me.role not in ('admin', 'empresa') or me.registration_completed_at is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if coalesce(btrim(p_job_title), '') = '' or coalesce(p_photo_path, '') <> auth.uid()::text || '/photo'
     or not public.photo_uploaded(p_photo_path) then
    raise exception 'missing_field' using errcode = '22023';
  end if;
  v_phone := public.normalize_phone(p_phone);
  if v_phone is null then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;
  begin
    update public.profiles set phone = v_phone, job_title = btrim(p_job_title), photo_path = p_photo_path
    where id = me.id;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    return public.reject_duplicate(me.id, v_constraint);
  end;
  return 'ok';
end;
$$;

-- Nome da empresa da própria conta (no cadastro a RLS ainda não libera a
-- tabela companies pra quem não terminou). Admin não tem empresa: null.
create or replace function public.my_company_name()
returns text
language sql
security definer
stable
set search_path = ''
as $$
  select c.name from public.profiles p join public.companies c on c.id = p.company_id
  where p.id = auth.uid() and p.active
$$;

revoke all on function public.my_company_name() from public, anon;
grant execute on function public.my_company_name() to authenticated;
