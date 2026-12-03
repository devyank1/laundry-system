-- Dados básicos de quem usa o app: nome, data de nascimento (idade), cargo e a
-- empresa à qual a conta está ligada (pelo convite). Admins também preenchem.

alter table public.profiles add column birth_date date;

-- Idade aceita: 16 a 100 anos.
create or replace function public.valid_birth_date(p date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p is not null
     and p <= (current_date - interval '16 years')::date
     and p >= (current_date - interval '100 years')::date
$$;

drop function public.complete_registration(text, text, text, text, text);

create function public.complete_registration(
  p_full_name text, p_cpf text, p_phone text, p_job_title text, p_photo_path text,
  p_birth_date date default null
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
  if not public.valid_birth_date(p_birth_date) then
    raise exception 'invalid_birth_date' using errcode = '22023';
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
      birth_date = p_birth_date,
      registration_completed_at = now()
    where id = me.id;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    return public.reject_duplicate(me.id, v_constraint);
  end;
  return 'ok';
end;
$$;

-- Quem já tinha cadastro (antes da data de nascimento) completa só o que falta.
create or replace function public.complete_basic_data(p_birth_date date, p_job_title text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
begin
  perform public.require_current_session();
  select * into me from public.profiles where id = auth.uid() and active;
  if me.id is null or me.registration_completed_at is null or me.birth_date is not null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if coalesce(btrim(p_job_title), '') = '' then
    raise exception 'missing_field' using errcode = '22023';
  end if;
  if not public.valid_birth_date(p_birth_date) then
    raise exception 'invalid_birth_date' using errcode = '22023';
  end if;
  update public.profiles set birth_date = p_birth_date, job_title = btrim(p_job_title) where id = me.id;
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

revoke all on function public.valid_birth_date(date) from public, anon;
revoke all on function public.complete_registration(text, text, text, text, text, date) from public, anon;
revoke all on function public.complete_basic_data(date, text) from public, anon;
revoke all on function public.my_company_name() from public, anon;
grant execute on function public.complete_registration(text, text, text, text, text, date) to authenticated;
grant execute on function public.complete_basic_data(date, text) to authenticated;
grant execute on function public.my_company_name() to authenticated;

-- Auditoria passa a registrar a data de nascimento (só o nome do campo).
create or replace function public.log_profile_data_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed text[] := array[]::text[];
begin
  if new.full_name is distinct from old.full_name then changed := array_append(changed, 'full_name'); end if;
  if new.cpf is distinct from old.cpf then changed := array_append(changed, 'cpf'); end if;
  if new.phone is distinct from old.phone then changed := array_append(changed, 'phone'); end if;
  if new.job_title is distinct from old.job_title then changed := array_append(changed, 'job_title'); end if;
  if new.photo_path is distinct from old.photo_path then changed := array_append(changed, 'photo_path'); end if;
  if new.birth_date is distinct from old.birth_date then changed := array_append(changed, 'birth_date'); end if;
  if cardinality(changed) > 0 then
    insert into public.admin_actions_log (actor_id, action, details)
    values (auth.uid(), 'profile_data_changed', jsonb_build_object('id', new.id, 'fields', to_jsonb(changed)));
  end if;
  return new;
end;
$$;
