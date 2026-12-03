begin;
select plan(11);

-- a: admin sem cadastro, b: vendedor já cadastrado sem data de nascimento, c: vendedor novo
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000b00a1', 'admin@basic.pgtap.local'),
  ('00000000-0000-0000-0000-0000000b00b1', 'antigo@basic.pgtap.local'),
  ('00000000-0000-0000-0000-0000000b00c1', 'novo@basic.pgtap.local');
insert into companies (id, name) values ('2b000000-0000-0000-0000-000000000001', 'Lavanderia Azul');
insert into profiles (id, role, company_id, is_owner, active, email, full_name, job_title, registration_completed_at) values
  ('00000000-0000-0000-0000-0000000b00a1', 'admin', null, false, true, 'admin@basic.pgtap.local', null, null, null),
  ('00000000-0000-0000-0000-0000000b00b1', 'empresa', '2b000000-0000-0000-0000-000000000001', true, true, 'antigo@basic.pgtap.local', 'Dono Antigo', 'Dono', now()),
  ('00000000-0000-0000-0000-0000000b00c1', 'empresa', '2b000000-0000-0000-0000-000000000001', false, true, 'novo@basic.pgtap.local', null, null, null);
insert into user_sessions (user_id, session_id) select id, id from auth.users where email like '%basic.pgtap.local';
insert into storage.objects (bucket_id, name) values
  ('profile-photos', '00000000-0000-0000-0000-0000000b00a1/photo'),
  ('profile-photos', '00000000-0000-0000-0000-0000000b00c1/photo');

set local role authenticated;

-- vendedor novo: empresa aparece no cadastro; data de nascimento obrigatória e plausível
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000b00c1","session_id":"00000000-0000-0000-0000-0000000b00c1","role":"authenticated"}';
select is(my_company_name(), 'Lavanderia Azul', 'quem ainda não terminou o cadastro já vê o nome da empresa');
select throws_ok($$ select complete_registration('Caio Reis', '529.982.247-25', '11987654321', 'Representante de vendas', '00000000-0000-0000-0000-0000000b00c1/photo') $$, '22023', 'invalid_birth_date', 'sem data de nascimento não completa');
select throws_ok($$ select complete_registration('Caio Reis', '529.982.247-25', '11987654321', 'Representante de vendas', '00000000-0000-0000-0000-0000000b00c1/photo', (current_date - interval '10 years')::date) $$, '22023', 'invalid_birth_date', 'menor de 16 anos é recusado');
select lives_ok($$ select complete_registration('Caio Reis', '529.982.247-25', '11987654321', 'Representante de vendas', '00000000-0000-0000-0000-0000000b00c1/photo', '1995-03-02') $$, 'vendedor completa com data de nascimento');
select is((select birth_date from profiles where id = '00000000-0000-0000-0000-0000000b00c1'), '1995-03-02'::date, 'data de nascimento guardada');

-- admin também preenche
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000b00a1","session_id":"00000000-0000-0000-0000-0000000b00a1","aal":"aal2","role":"authenticated"}';
select is(my_company_name(), null, 'admin não tem empresa');
select lives_ok($$ select complete_registration('Yan Teste', '111.444.777-35', '11912345678', 'Líder técnico', '00000000-0000-0000-0000-0000000b00a1/photo', '1990-01-01') $$, 'admin completa os dados básicos');
select lives_ok($$ select update_my_contact('11912345678', 'Representante de vendas', '00000000-0000-0000-0000-0000000b00a1/photo') $$, 'admin edita o próprio cargo');

-- cadastro antigo: completa só nascimento + cargo, uma vez
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000b00b1","session_id":"00000000-0000-0000-0000-0000000b00b1","role":"authenticated"}';
select lives_ok($$ select complete_basic_data('1980-07-15', 'Dono(a) / Sócio(a)') $$, 'cadastro antigo completa o que falta');
select throws_ok($$ select complete_basic_data('1981-07-15', 'Gerente') $$, '42501', null, 'data de nascimento não é trocada por aqui depois');
reset role;
select ok(
  exists (select 1 from admin_actions_log where action = 'profile_data_changed'
          and details->>'id' = '00000000-0000-0000-0000-0000000b00b1' and details->'fields' ? 'birth_date'
          and details::text not like '%1980%'),
  'auditoria registra a mudança da data de nascimento sem o valor'
);

select * from finish();
rollback;
