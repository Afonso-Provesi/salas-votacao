# Crawler de premiações

Gera o JSON de evento do app (`schema_version: 1`) a partir das páginas da **Wikipedia** de cada premiação.

## Por que Wikipedia e não o site oficial?

Os sites oficiais (thegameawards.com, oscars.org) são montados por JavaScript e mudam de layout a cada edição.
Um crawler neles quebraria todo ano. Já as páginas da Wikipedia ("The Game Awards 2026", "98th Academy Awards")
usam o mesmo template de tabela de indicados há anos e têm uma API pública e estável. O HTML vem da API REST da
Wikimedia e é analisado com BeautifulSoup.

## Uso

```bash
pip install -r tools/crawler/requirements.txt

python tools/crawler/crawler.py tga 2026
python tools/crawler/crawler.py oscar 2026            # ano da cerimônia (2026 = 98ª)
python tools/crawler/crawler.py page "Golden_Globe_Awards_2026" --id globo-de-ouro-2026 --name "Golden Globes"

python tools/crawler/crawler.py tga 2026 --dry-run    # só mostra o resumo
python tools/crawler/crawler.py tga 2026 --html pagina.html   # usa HTML salvo, sem rede

npm run catalog:validate     # valida todos os JSON com o schema zod do app
npm run crawler:test         # testes do parser
```

A saída vai para `packages/shared/catalog/<id>.json`, e o servidor carrega todos os arquivos dessa pasta no boot.

**Atualização anual automática:** o workflow roda sozinho no fim de novembro e em meados de dezembro (TGA)
e no fim de janeiro e fim de março (Oscar). Cada execução abre ou atualiza um PR; depois do merge, o Render faz o deploy e
o evento aparece no app. O servidor **não** roda o crawler: no plano free o disco é apagado a cada deploy/reinício,
então o catálogo vive no repositório.

**Pelo GitHub, sem instalar nada:** vá em *Actions → Atualizar catálogo → Run workflow*, escolha a premiação e o ano.
O workflow roda o crawler, valida e abre um PR com o JSON. Antes da primeira vez, ative
*Settings → Actions → General → Allow GitHub Actions to create and approve pull requests*.

## O que o parser entende

- **Formato atual da Wikipedia:** o nome da categoria fica numa linha de `<th>` e a lista na linha seguinte;
  o vencedor fica no topo, com os outros indicados aninhados.
- **Formato antigo:** o nome em `<div><b>…</b></div>` dentro da célula, seguido de uma lista plana.
- **Empates:** vários vencedores no topo da lista.
- **Antes da cerimônia:** lista sem vencedores.
- **Nomes limpos, com o resto no subtítulo:**
  - Atuação: `Manni L. Perez as Lucia Caminos – GTA VI` vira **Manni L. Perez** / *Lucia Caminos — GTA VI*.
  - Atleta: `Jung "Chovy" Ji-hoon – Gen.G` vira **Chovy** / *Jung Ji-hoon — Gen.G*.
  - Canção: `"Golden" from KPop Demon Hunters` vira **Golden** / *KPop Demon Hunters — …*.
  - Descritor entre parênteses: `Sentimental Value (Norway) in Norwegian…` vira **Sentimental Value** / *Norway — in Norwegian…*.
- **Apelidos de busca:** traduções PT-BR das categorias ("Melhor Filme", "GOTY", "Trilha"), algarismos romanos
  (`Hades II` → `Hades 2`), subtítulo (`Hollow Knight: Silksong` → `Silksong`) e siglas (`GTA VI`).

## Identificadores estáveis

Se o arquivo de saída já existe, o crawler **reaproveita os IDs** de categorias e indicados, casando por nome ou apelido,
e preserva os `image_url` já preenchidos. Assim, rodar de novo depois de uma correção na Wikipedia não quebra cédulas
exportadas. O `event_version` só sobe quando o conteúdo realmente muda. Os vencedores são mostrados no terminal, mas não
vão para o JSON: no app, quem marca o vencedor é o host.

## Limitações

- Depende do template da Wikipedia. Se mudar de novo, os testes com páginas reais de exemplo (`tests/fixtures`) ajudam
  a ajustar o parser. Sempre confira o PR antes do merge.
- A Wikimedia limita requisições por IP. O crawler faz uma requisição por execução, com User-Agent identificado e
  espera automática em caso de HTTP 429.
- As imagens dos indicados não são coletadas.
