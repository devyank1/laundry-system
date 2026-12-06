begin;
select plan(9);

select ok(public.request_city_load(9999999, 'Cidade Teste', 'SP'), 'cidade nova: dispara a carga');
select is((select status from public.municipalities where code = 9999999), 'loading', 'fica carregando');
select ok(not public.request_city_load(9999999, 'Cidade Teste', 'SP'), 'pedido repetido não dispara de novo');

update public.municipalities set requested_at = now() - interval '20 minutes' where code = 9999999;
select ok(public.request_city_load(9999999, 'Cidade Teste', 'SP'), 'carga parada há 20 min: dispara de novo');

update public.municipalities set status = 'failed' where code = 9999999;
select ok(public.request_city_load(9999999, 'Cidade Teste', 'SP'), 'carga que falhou: dispara de novo');

update public.municipalities set status = 'ready' where code = 9999999;
select ok(not public.request_city_load(9999999, 'Cidade Teste', 'SP'), 'cidade pronta não recarrega');

insert into public.res_cells (municipality, cell_id, geom, houses, condo_houses, apartments, other, pop_est)
values (9999999, 1, 'SRID=4326;POINT(-30 -5)', 1, 0, 0, 0, 3);
update public.municipalities set last_used_at = now() - interval '31 days' where code = 9999999;
select results_eq($$ select public.evict_stale_cities(30) $$, $$ values (9999999) $$, 'sem uso há 31 dias: esquecida');
select is((select count(*)::int from public.res_cells where municipality = 9999999), 0, 'células vão junto');

set local role anon;
select throws_ok($$ select public.evict_stale_cities(1) $$, '42501', null, 'anon não executa');

select * from finish();
rollback;
