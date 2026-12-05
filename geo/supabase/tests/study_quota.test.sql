begin;
select plan(4);
select ok(public.take_study_quota('company:t', 2), '1º estudo cabe');
select ok(public.take_study_quota('company:t', 2), '2º estudo cabe');
select ok(not public.take_study_quota('company:t', 2), '3º passa do limite');
set local role anon;
select throws_ok($$ select public.take_study_quota('x', 1) $$, '42501', null, 'anon não executa');
select * from finish();
rollback;
