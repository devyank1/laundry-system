# Geolocalizador — plano de implementação

**Objetivo:** estudo de ponto de até 3 endereços com nota 0–100 explicada,
fontes declaradas, em qualquer município (teste: São José do Rio Preto, IBGE
3549805).

**Spec:** `docs/superpowers/specs/2026-12-05-geolocalizador-design.md`

**Arquitetura:** projeto Supabase separado (`geo/`), PostGIS, Edge Function
`study`; o app chama por uma Edge Function própria (`geo-study`) com segredo
servidor-a-servidor. Carga por município a partir de arquivos públicos.

## Descobertas que mudam o detalhe (verificadas em 2026-12-05)

- **CNEFE 2022 por município** (IBGE FTP,
  `Cadastro_Nacional_de_Enderecos_para_Fins_Estatisticos/Censo_Demografico_2022/Arquivos_CNEFE/CSV/Municipio/<UF>/<cod>_<NOME>.zip`):
  Rio Preto = 6,4 MB zip / 258 mil linhas. Cada endereço tem LATITUDE,
  LONGITUDE, COD_SETOR, COD_ESPECIE (1 domicílio particular, 4 ensino,
  5 saúde, 6 outras finalidades…), COD_TIPO_ESPECI (101 casa, 102 casa de
  vila/condomínio, 103 apartamento, 104 outros) e DSC_ESTABELECIMENTO (nome
  do estabelecimento observado em campo). Rio Preto: 220 mil domicílios
  (50,7 mil apartamentos) e 40 estabelecimentos com "LAVANDERIA" no nome.
  → CNEFE cobre demanda **e** uma primeira camada de concorrentes (observados
  em campo em 2022), escolas e saúde, com coordenada precisa.
- **Agregados por setor 2022** (`.../Agregados_por_Setores_Censitarios/malha_com_atributos/setores/csv/BR_setores_CD2022.csv`,
  107 MB, Brasil): por setor `v0001` pessoas, `v0002` domicílios, `v0003`
  domicílios particulares, `v0005` média de moradores, `AREA_KM2`. Liga ao
  CNEFE por `CD_SETOR` (no CNEFE o código vem com sufixo `P`).
- CNPJ: entra quando houver conta Google (BigQuery / Base dos Dados), Marco 2.

## Global Constraints

- Nada de chave/segredo no navegador; TomTom, Google e o segredo app↔geo só em
  secrets de Edge Function.
- LGPD: domicílios só agregados em células; estabelecimentos só nome e
  coordenada; sem razão social, sócios, e-mail, telefone.
- Todo número do estudo carrega `source_id`; tabela `sources` com órgão, URL,
  licença, data de referência e data da carga.
- Estimativa sempre rotulada como estimativa.
- Pesos iniciais: concorrência 35, demanda 35, movimento 20, estudantes 10.
  Concorrente: direto 1, indireto 0,5, não confirmado 0,25, ignorado 0.
- Raio padrão 500 m; opção 1 km.
- Banco principal só muda no Marco 3 (salvar estudo no cliente) — publicar
  exige aprovação do usuário.

## Review Focus

1. Endereço digitado fora do município carregado → estudo diz "município sem
   dados ainda", não nota zero.
2. Célula/setor com valores sigilosos ("x" no IBGE) → tratar como ausente,
   não como zero.
3. Raio sobre a divisa do município → somar o que houver, avisar cobertura parcial.
4. Overpass/TomTom/Google fora do ar ou sem chave → estudo sai sem aquela
   parte, com aviso, e a nota redistribui o peso.
5. Mesmo concorrente vindo de CNEFE, OSM e Places → deduplicar por nome
   normalizado + distância < 60 m.

---

## Marco 1 — local, sem credenciais

### Task 1: Esqueleto `geo/` e esquema
- `geo/supabase/config.toml` com `project_id = "geolocalizador"` e portas
  próprias (api 55421, db 55422, studio 55423, inbucket 55424…) para rodar ao
  lado do Supabase do app.
- Migration `0001_base.sql`: `create extension postgis`;
  - `sources(id text pk, name, publisher, url, license, ref_date date, loaded_at timestamptz)`
  - `municipalities(code int pk, name, uf, loaded_at, cnefe_ref date)`
  - `res_cells(municipality int, cell_id bigint, geom geography(point), houses int, condo_houses int, apartments int, other int, pop_est real, primary key(municipality, cell_id))`
    — célula = grade de 0,0015° (~165 m), ponto no centróide dos domicílios.
  - `places(id bigserial pk, municipality int, kind text check in ('lavanderia','ensino','saude','superior'), name text, geom geography(point), source_id text references sources, external_id text, extra jsonb)`
  - `competitor_feedback(place_key text pk, verdict text check in ('nao_existe','direto','indireto','industrial'), updated_at)`
  - `api_cache(key text pk, payload jsonb, expires_at timestamptz)`
  - índices GiST em `geom`.
  - RLS ligada em tudo, sem policies (só service role / funções).
- Função SQL `study_area(lat float8, lng float8, radius_m int) returns jsonb`
  (security definer, só service role): soma células no raio; lista `places`
  no raio com distância.
- Teste pgTAP `geo/supabase/tests/study_area.test.sql`: células dentro/fora do
  raio; places ordenados por distância; anon não executa.

### Task 2: Carga CNEFE + setores (script Node)
- `geo/etl/load-municipality.ts <codigo-ibge>`: baixa o zip do CNEFE do
  município e as linhas do município no CSV de setores (stream, filtra por
  `CD_MUN`), calcula `pop_est` por domicílio = `v0001 / v0003` do setor
  ("x" ou 0 → média do município), agrega em células, extrai estabelecimentos:
  `COD_ESPECIE=4` → ensino, `5` → saúde, `DSC_ESTABELECIMENTO ~ /LAVAND/i` →
  lavanderia. Grava via conexão Postgres (`GEO_DB_URL`). Idempotente por município.
- Funções puras em `geo/etl/transform.ts` com testes (vitest): parse de linha,
  célula, pop por setor com sigilo, classificação de estabelecimento.
- Critério: Rio Preto carrega em < 2 min; ~220 mil domicílios somados batem
  com o CNEFE; 40 lavanderias.

### Task 3: Nota e classificação (TS puro, compartilhado)
- `geo/core/score.ts`:
  - `classifyCompetitor({name, sources, placesStatus?, feedback?}) → 'direto'|'indireto'|'nao_confirmado'|'ignorado'`
    (palavras: "self", "autoatend", "express", lista de marcas → direto;
    "industrial", "hospitalar", "hotel" → ignorado; Places fechado → ignorado;
    só CNEFE/CNPJ sem confirmação → nao_confirmado; resto → indireto).
  - `scoreStudy(input) → {total, parts:[{key, score, weight, reasons[]}]}`
    com sub-notas comparadas à mediana do município (densidade de domicílios
    por km² e % apartamento) e penalidade por concorrente ponderado (500 m
    pesa 1, 500–1000 m pesa 0,4).
  - Redistribui pesos quando uma parte falta (Review Focus 4).
- Testes com casos "4 de Março (3 concorrentes)" × "Castelo Branco (0, muitos aptos)".

### Task 4: Edge Function `study` (geo)
- Entrada `{addresses:[{text}|{lat,lng}], radius}`; header `x-geo-secret`.
- Geocodificação: Nominatim (User-Agent genérico, 1 req/s, cache 30 dias) com
  `countrycodes=br`; resultado fora do município carregado → aviso.
- Overpass: classe da via mais próxima + ímãs no raio (cache 30 dias).
- TomTom Flow e Google Places só se a chave existir (Marco 2).
- Chama `study_area`, deduplica concorrentes, classifica, pontua, devolve
  JSON com fontes.
- Testes Deno com fetch simulado.

### Task 5: App — `geo-study` + tela
- Edge Function do app `geo-study`: exige login, papel empresa/admin, limite
  de 30 estudos/dia por empresa; repassa ao geo com `GEO_URL` e `GEO_SECRET`.
- Tela **Estudo de ponto** (menu do topo e botão no cliente): até 3
  endereços, raio, resultado com mapa (MapLibre + OpenFreeMap, carregado sob
  demanda), cards no estilo `CardDialog`, fontes no rodapé, PDF.
- Testes da tela com a função simulada.

## Marco 2 — nuvem (precisa do usuário)
- Projeto Supabase do geo criado pelo usuário; deploy; secrets.
- Carga de Rio Preto na nuvem.
- Chaves TomTom e Google (Places) → secrets do geo.
- CNPJ via BigQuery/Base dos Dados (GitHub Actions mensal).

## Marco 3 — salvar estudo no cliente
- Migration no banco do app (`client_studies`), com aprovação para publicar.
