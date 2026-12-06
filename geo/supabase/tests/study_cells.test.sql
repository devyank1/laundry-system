begin;
select plan(3);
insert into public.municipalities (code, name, uf) values (9999999, 'Cidade Teste', 'SP');
insert into public.res_cells (municipality, cell_id, geom, houses, condo_houses, apartments, other, pop_est) values
  (9999999, 1, 'SRID=4326;POINT(-30.3800 -5.8210)', 10, 0, 30, 0, 100),
  (9999999, 2, 'SRID=4326;POINT(-30.3800 -5.8300)', 5, 0, 0, 0, 15);
select is(jsonb_array_length(public.study_cells(-5.82, -30.38, 500)), 1, 'só células dentro do raio + 300 m');
select is(public.study_cells(-5.82, -30.38, 500)->0->>2, '40', 'soma dos domicílios da célula');
set local role anon;
select throws_ok($$ select public.study_cells(0, 0, 1) $$, '42501', null, 'anon não executa');
select * from finish();
rollback;
