# Geolocalizador de ponto (estudo de localização) — design

Data: 2026-12-05 · Status: aprovado em 2026-12-05 (com Google Places na v1)

## Por quê

O lead caller conversa com um investidor que quer abrir uma lavanderia e já tem
endereços em mente. Hoje a escolha é no "achismo". O estudo responde, com
números e fonte declarada, "qual desses pontos é melhor e por quê" — ex.: a
Av. 4 de Março já tem 3 lavanderias por perto; a Av. Castelo Branco não tem
nenhuma e tem muitos apartamentos em volta. Um estudo convincente ajuda o
cliente a fechar.

Ferramentas de mercado (Mapfry e similares) revendem bases públicas e pagas
com preço para grandes empresas. Este é o nosso "Frankenstein": as mesmas
bases públicas, tratadas por nós, com custo perto de zero até haver vendas.

## Objetivos

- Comparar até 3 endereços candidatos numa tela, com nota de 0 a 100 por
  endereço e o porquê da nota.
- Funcionar em qualquer município do Brasil. Testes em São José do Rio Preto (SP).
- Cada número mostra a fonte e a data de referência.
- Conforme a LGPD: só dados de empresas e agregados; nada de pessoa física.
- Estudo pronto em poucos segundos.
- Exportar o estudo em PDF para mandar ao cliente e salvar no cliente (lead).

## Fora da primeira versão (não-objetivos)

- Mapa de calor da cidade sugerindo regiões (o vendedor sempre parte de endereços).
- IA (resumo em texto do estudo pode vir depois).
- Apto (lançamentos): pendente de preço com o comercial deles.
- Contagem real de carros e pedestres: não existe barata no Brasil (ver "Movimento").
- TomTom Traffic Stats: vendido por km com contrato (~£14 mil por pacote).

## Anti-objetivos (seria fracasso mesmo funcionando)

- Mostrar estimativa como se fosse medição. Toda estimativa é rotulada.
- Expor nome/CPF de sócio, ou razão social de MEI (contém nome e CPF do dono).
- Chave de API ou segredo no navegador.
- Estudo que depende de serviço pago para abrir.

## Abordagens consideradas

1. **Base própria enxuta, atualizada por mês (escolhida).** Um processo mensal
   extrai das bases oficiais só o necessário, já com coordenadas, para um banco
   nosso. O estudo consulta esse banco (rápido, qualquer cidade). OSM e TomTom
   são consultados na hora, só no raio do endereço.
2. Consultar na hora o Base dos Dados (BigQuery). Sem processo mensal, mas
   segundos por estudo, gasta cota de consulta e as lavanderias continuam sem
   coordenada.
3. Só APIs na hora (OSM, TomTom, Google). Mais simples, mas perde o Censo por
   quarteirão e acha menos concorrentes.

Decisão do usuário: 1, usando o Base dos Dados (BigQuery, cota grátis de 1 TB
de consulta/mês) como fonte da extração mensal, e com o geolocalizador num
**projeto Supabase separado**, chamado pelo app como API externa.

## Arquitetura

```
Navegador (vendedor/dono/admin, logado no app)
  └─► Edge Function do app: geo-study
        · confere login e papel (empresa ou admin), limita uso por empresa
        · chama o geolocalizador servidor-a-servidor (chave secreta no header)
          └─► Geolocalizador (projeto Supabase novo, PostGIS)
                · Edge Function study: geocodifica, consulta a base, OSM e
                  TomTom, calcula a nota, devolve JSON com fontes
                · tabelas: concorrentes, quarteirões, escolas, ensino superior,
                  saúde, fontes, cache
Processo mensal (GitHub Actions agendado)
  └─► BigQuery (Base dos Dados) + IBGE + INEP + CNES → tratamento → geo Supabase
```

- Código em `geo/` neste repositório (migrations, functions e script do
  processo mensal), banco no projeto Supabase novo.
- O app só conhece a URL do geolocalizador e a chave, guardadas como secrets das
  Edge Functions do app. O navegador nunca fala direto com o geolocalizador.
- O app salva o resultado do estudo no cliente (lead) no banco principal, para
  reabrir sem recalcular e exportar PDF.

## Bases e uso

| Base | Fonte | O que guardamos | Atualização |
|---|---|---|---|
| Concorrentes (cadastro) | CNPJ aberto da Receita (via Base dos Dados) | Estabelecimentos **ativos** com CNAE 9601-7/01 (Lavanderias) como atividade **principal ou secundária**; 9601-7/02 e 9601-7/03 marcados como "relacionado". CNPJ, nome fantasia, endereço comercial, data de abertura, coordenada | Mensal |
| Concorrentes (funcionando) | Google Places (Nearby Search) | Na hora, raio do estudo: lavanderias com status de funcionamento, nº e data das avaliações, tipo; cruzadas com o CNPJ | Na hora, cache de 30 dias |
| Moradias | IBGE Censo 2022 por setor censitário | Por setor: centróide, área, população, domicílios, moradores por domicílio; % apartamento quando houver | Fixo (Censo) |
| Casas × apartamentos | IBGE CNEFE 2022 (endereços com coordenadas) | Para cada endereço residencial: coordenada e espécie/tipo (casa, apartamento) — **agregado** por setor e por célula de grade; não guardamos endereço individual | Fixo |
| Estudantes | INEP Censo Escolar e Censo da Educação Superior | Escolas e campi com coordenada e nº de matrículas | Anual |
| Saúde | Datasus CNES | Estabelecimentos com coordenada e tipo | Mensal |
| Ruas e ímãs | OpenStreetMap (Overpass) | Na hora, raio do estudo: classe da via do endereço; mercados, padarias, farmácias, academias, shoppings | Na hora, com cache de 30 dias |
| Trânsito | TomTom Traffic Flow | Na hora: velocidade atual × velocidade livre no trecho do endereço | Na hora, cache de 1 dia |

Coordenada dos concorrentes: o CNPJ não tem lat/lng. Casamos CEP + número com o
CNEFE (que tem coordenada por endereço). Sem casamento exato: centróide do CEP
ou da face de quadra, com a precisão marcada ("aproximada"). Sem nada:
geocodificação por serviço externo como último recurso.

## Concorrentes verdadeiros

O CNAE 9601-7/01 mistura autosserviço (concorrente direto), lavanderia
tradicional (indireto), industrial (não concorre), empresas paradas e deixa de
fora unidades com CNPJ da matriz em outra cidade. Camadas:

1. CNPJ (principal ou secundária, ativa).
2. Google Places no raio: confirma funcionamento (aberto, avaliações recentes)
   e acha unidades sem CNPJ local. Casamento CNPJ × Places por nome e distância.
3. OSM: `shop=laundry`, `self_service=yes` como complemento.
4. Lista de marcas de autosserviço (rede/franquia) reconhecidas pelo nome.
5. Classificação: **Direto** (autosserviço), **Indireto** (tradicional),
   **Não confirmado** (só CNPJ, sem sinal de funcionamento), **Ignorado**
   (industrial/hospitalar/hotelaria). Pesos na nota: 1 / 0,5 / 0,25 / 0.
6. Correção do vendedor ("não existe mais", "é autosserviço"), guardada no
   geolocalizador e aplicada nos próximos estudos.

## O estudo

Entrada: 1 a 3 endereços (texto com autocompletar), município, raio
(padrão 500 m, opção 1 km).

Para cada endereço:

1. **Concorrência**: lavanderias num raio de 500 m e de 1 km, com distância,
   nome, classificação (direto/indireto/não confirmado), "aberta desde" e
   avaliações. Mapa com os pinos.
2. **Demanda (moradias)**: domicílios e população estimados no raio (soma dos
   setores ponderada pela área do setor dentro do círculo); % em apartamento;
   densidade comparada à mediana do município.
3. **Movimento**: classe da via (avenida principal / coletora / local, OSM),
   ímãs de movimento no raio, congestionamento TomTom no horário de pico.
   Resultado em Alto / Médio / Baixo, rotulado "estimativa".
4. **Estudantes**: matrículas no ensino superior e escolas no raio.
5. **Nota 0–100** com pesos iniciais (ajustáveis depois de estudos reais):
   concorrência 35%, demanda 35%, movimento 20%, estudantes 10%. Cada parte
   mostra a sua sub-nota e a frase que a explica ("3 lavanderias a menos de
   500 m: −45 pontos").

Comparação: cards lado a lado, o melhor endereço destacado, mapa com os
círculos. Rodapé com todas as fontes e datas de referência.

## Telas no app

- Novo item **Estudo de ponto** no cliente (lead) e no menu do topo. Abre o
  formulário de endereços.
- Resultado: mapa (MapLibre com tiles gratuitos do OpenStreetMap, sem chave)
  com até 3 círculos e pinos; cards com nota e detalhes; botão **Baixar PDF**;
  botão **Salvar no cliente**.
- Quem vê: dono e vendedores da empresa, e admin.

## LGPD

- Do CNPJ guardamos só dados da empresa: CNPJ, nome fantasia, endereço
  comercial, CNAE, situação e data de abertura. Não guardamos quadro de
  sócios, e-mail nem telefone.
- MEI: a razão social contém nome e CPF do dono; não guardamos a razão social
  de nenhum estabelecimento, e quando não houver nome fantasia mostramos
  "Lavanderia (sem nome fantasia)".
- Censo, CNEFE, INEP e CNES: só agregados ou estabelecimentos; nenhum dado de
  pessoa. Do CNEFE guardamos só contagens agregadas, não endereços.
- Os endereços digitados no estudo são do cliente da empresa e ficam no banco
  principal, com as mesmas regras de acesso do cliente (lead). O geolocalizador
  só guarda cache por coordenada arredondada, sem nome de cliente.

## Fontes declaradas

Tabela `sources` no geolocalizador: id, nome, órgão, URL, licença, data de
referência dos dados e data da última carga. Todo número do estudo leva o id
da fonte; a tela e o PDF mostram "Fonte: IBGE, Censo 2022 (ref. 2022), carga
em dd/mm/aaaa".

## Custos esperados

- Supabase do geolocalizador: grátis até 500 MB; se a base nacional não couber,
  plano Pro (US$ 25/mês). Medir com Rio Preto e projetar antes de decidir.
- BigQuery: modo sandbox / cota grátis de 1 TB de consulta por mês; a extração
  mensal deve gastar dezenas de GB.
- TomTom Traffic Flow: cota grátis mensal; cache evita repetir consultas.
- Google Places: cota grátis mensal por SKU (confirmar números na configuração);
  1 busca por endereço, cache de 30 dias. Conta Google Cloud pede cartão.
- OSM Overpass e tiles: grátis, com limites de uso; cache de 30 dias.

## Riscos e pontos a verificar no plano

- Base dos Dados ter o CNEFE 2022; senão, baixar do IBGE por município.
- Censo 2022 por setor: quais variáveis já foram publicadas (renda por setor
  pode não estar disponível; não é necessária na v1).
- Limites de uso do Overpass público e do geocodificador escolhido para os
  endereços digitados.
- Tamanho da base nacional.

## Deixado para o construtor

- Fórmulas exatas das sub-notas (respeitando: transparente, explicada em
  frase, comparada ao próprio município).
- Escolha do geocodificador dos endereços digitados (grátis com limite
  aceitável, chave só no servidor).
- Detalhes visuais do mapa e dos cards, no estilo dos painéis atuais.
