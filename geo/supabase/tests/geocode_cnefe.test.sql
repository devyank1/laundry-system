begin;
select plan(8);

insert into public.municipalities (code, name, name_norm, uf) values (9999999, 'Cidade Teste', 'cidade teste', 'SP'), (9999998, 'Teste do Norte', 'teste do norte', 'RJ');
insert into public.street_points (municipality, street, street_label, number, geom) values
  (9999999, 'presidente castelo branco', 'AVENIDA PRESIDENTE CASTELO BRANCO', 1000, 'SRID=4326;POINT(-49.37 -20.80)'),
  (9999999, 'presidente castelo branco', 'AVENIDA PRESIDENTE CASTELO BRANCO', 1500, 'SRID=4326;POINT(-49.36 -20.81)'),
  (9999999, 'alberto andalo', 'AVENIDA ALBERTO ANDALO', 3000, 'SRID=4326;POINT(-49.38 -20.82)');

select is(public.geocode_cnefe('cidade teste', 'SP', 'castelo branco', 1400)->>'number', '1500', 'rua parecida e número mais próximo');
select is(public.geocode_cnefe('cidade teste', null, 'presidente castelo branco', 900)->>'number', '1000', 'sem UF também acha');
select is(public.geocode_cnefe('cidade teste', 'SP', 'alberto andalo', 3001)->>'street', 'AVENIDA ALBERTO ANDALO', 'rótulo do CNEFE');
select is(public.geocode_cnefe('campinas', 'SP', 'alberto andalo', 1)->>'status', 'cidade_sem_dados', 'cidade não carregada');
select is(public.geocode_cnefe('cidade teste', 'SP', 'xyzw qwerty', 1)->>'status', 'rua_nao_encontrada', 'rua inexistente');

select is(public.geocode_cnefe('teste', 'SP', 'alberto andalo', 3000)->>'status', 'ok', 'nome curto da cidade acha o município');
select is(public.geocode_cnefe('teste', null, 'alberto andalo', 3000)->>'status', 'cidade_sem_dados', 'nome curto ambíguo (duas cidades) não chuta');

set local role anon;
select throws_ok($$ select public.geocode_cnefe('a', null, 'b', 1) $$, '42501', null, 'anon não executa');

select * from finish();
rollback;
