begin;
select plan(6);

-- a: admin sem cadastro, c: vendedor novo
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000b00a1', 'admin@basic.pgtap.local'),
  ('00000000-0000-0000-0000-0000000b00c1', 'novo@basic.pgtap.local');
insert into companies (id, name) values ('2b000000-0000-0000-0000-000000000001', 'Lavanderia Azul');
insert into profiles (id, role, company_id, is_owner, active, email, full_name, job_title, registration_completed_at) values
  ('00000000-0000-0000-0000-0000000b00a1', 'admin', null, false, true, 'admin@basic.pgtap.local', null, null, null),
  ('00000000-0000-0000-0000-0000000b00c1', 'empresa', '2b000000-0000-0000-0000-000000000001', false, true, 'novo@basic.pgtap.local', null, null, null);
insert into user_sessions (user_id, session_id) select id, id from auth.users where email like '%basic.pgtap.local';
insert into storage.objects (bucket_id, name) values
  ('profile-photos', '00000000-0000-0000-0000-0000000b00a1/photo'),
  ('profile-photos', '00000000-0000-0000-0000-0000000b00c1/photo');

set local role authenticated;

-- vendedor novo: empresa aparece já no cadastro; cargo é texto livre
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000b00c1","session_id":"00000000-0000-0000-0000-0000000b00c1","role":"authenticated"}';
select is(my_company_name(), 'Lavanderia Azul', 'quem ainda não terminou o cadastro já vê o nome da empresa');
select lives_ok($$ select complete_registration('Caio Reis', '529.982.247-25', '11987654321', 'Representante de vendas', '00000000-0000-0000-0000-0000000b00c1/photo') $$, 'vendedor completa o cadastro');
select is((select job_title from profiles where id = '00000000-0000-0000-0000-0000000b00c1'), 'Representante de vendas', 'cargo guardado como escrito');

-- admin também faz o cadastro
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000b00a1","session_id":"00000000-0000-0000-0000-0000000b00a1","aal":"aal2","role":"authenticated"}';
select is(my_company_name(), null, 'admin não tem empresa');
select lives_ok($$ select complete_registration('Yan Teste', '111.444.777-35', '11912345678', 'Líder técnico', '00000000-0000-0000-0000-0000000b00a1/photo') $$, 'admin completa o cadastro');
select lives_ok($$ select update_my_contact('11912345678', 'Diretor comercial', '00000000-0000-0000-0000-0000000b00a1/photo') $$, 'admin edita o próprio cargo');

select * from finish();
rollback;
