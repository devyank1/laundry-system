begin;
select plan(8);

insert into public.sources (id, name, publisher, url, license) values
  ('cnefe2022', 'CNEFE 2022', 'IBGE', 'https://ftp.ibge.gov.br', 'Dados públicos');
insert into public.municipalities (code, name, uf) values (3549805, 'São José do Rio Preto', 'SP');

-- centro de teste: -20.8200, -49.3800. 0,001° de latitude ≈ 111 m.
insert into public.res_cells (municipality, cell_id, geom, houses, apartments, pop_est) values
  (3549805, 1, 'SRID=4326;POINT(-49.3800 -20.8210)', 10, 30, 100),   -- ~111 m
  (3549805, 2, 'SRID=4326;POINT(-49.3800 -20.8240)', 5, 0, 15),      -- ~444 m
  (3549805, 3, 'SRID=4326;POINT(-49.3800 -20.8300)', 50, 50, 300);   -- ~1110 m
insert into public.places (municipality, kind, name, geom, source_id) values
  (3549805, 'lavanderia', 'LONGE', 'SRID=4326;POINT(-49.3800 -20.8240)', 'cnefe2022'),
  (3549805, 'lavanderia', 'PERTO', 'SRID=4326;POINT(-49.3800 -20.8205)', 'cnefe2022'),
  (3549805, 'ensino', 'FORA', 'SRID=4326;POINT(-49.3800 -20.8300)', 'cnefe2022');

select is((public.study_area(-20.82, -49.38, 500)->>'households')::int, 45, 'soma só as células no raio');
select is((public.study_area(-20.82, -49.38, 500)->>'apartments')::int, 30, 'apartamentos no raio');
select is((public.study_area(-20.82, -49.38, 1200)->>'households')::int, 145, 'raio maior pega a terceira célula');
select is(jsonb_array_length(public.study_area(-20.82, -49.38, 500)->'places'), 2, 'places dentro do raio');
select is(public.study_area(-20.82, -49.38, 500)->'places'->0->>'name', 'PERTO', 'ordenados por distância');
select is((public.study_area(-20.82, -49.38, 500)->>'nearest_municipality')::int, 3549805, 'município mais próximo');
select ok((public.study_area(-10.0, -40.0, 500)->>'nearest_km')::numeric > 100, 'longe de tudo: distância grande');

set local role anon;
select throws_ok($$ select public.study_area(-20.82, -49.38, 500) $$, '42501', null, 'anon não executa');

select * from finish();
rollback;
