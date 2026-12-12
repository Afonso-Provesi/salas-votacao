# Salas de Votação 🏆

Salas de votação síncrona em tempo real, no estilo de premiações transmitidas ao vivo (referência: **The Game Awards**).
Um host cria a sala e compartilha o código; os amigos entram e votam pelo celular enquanto assistem. O host conduz
a apresentação em qualquer ordem: foca uma categoria, revela os votos (os avatares aparecem sobre os indicados) e marca o vencedor.
No final aparece o placar de acertos.

- **Catálogo oficial:** The Game Awards 2026 (31 categorias) e Oscar 2026 (24 categorias), em `packages/shared/catalog/`.
- **Crawler em Python:** gera novos eventos a partir da Wikipedia, pelo terminal ou pelo GitHub Actions. Veja [tools/crawler](tools/crawler/README.md).
- **Eventos personalizados:** editor no app, com import/export em JSON.
- **Cédulas portáteis:** exporte seus votos e importe depois, com relatório de compatibilidade (total, parcial ou inválida).
- **Busca fuzzy do host:** encontra categorias por nome, apelido (ex.: "goty", "trilha") ou indicado.
- **Tempo real sem polling:** snapshot na entrada e depois deltas versionados, com resincronização automática.
- **Resiliência:** reconexão com `session_token`, transferência de host, expulsão com bloqueio de reentrada.

A arquitetura, as decisões e os riscos estão em **[docs/ARQUITETURA.md](docs/ARQUITETURA.md)**.

## Estrutura

```
packages/shared   contratos: schemas zod, protocolo Socket.IO, reducer de deltas, matching de cédulas, catálogo JSON
apps/server       Node + Socket.IO (estado em memória)
apps/client       React + Vite (site estático)
tools/crawler     crawler Python (Wikipedia → JSON de evento)
render.yaml       blueprint do Render (1 serviço)
```

## Rodando localmente

Requer Node 20 ou superior.

```bash
npm install
npm run dev          # servidor em http://localhost:4000 e cliente em http://localhost:5173
npm test             # testes de todos os pacotes
npm run typecheck
npm run build
```

Variáveis de ambiente: veja `apps/server/.env.example` e `apps/client/.env.example`.

## Deploy no Render

O servidor entrega o site e o tempo real na mesma URL, então **não é preciso configurar nenhuma URL ou variável**.

1. Em [dashboard.render.com](https://dashboard.render.com), clique em **New → Blueprint**, conecte o GitHub e escolha este repositório.
2. Confirme. O Render lê o `render.yaml`, faz o build e publica em `https://salas-votacao-app.onrender.com`
   (ou um nome parecido, se esse já existir). Essa é a URL que você manda para os amigos.

A cada push na `main`, o Render faz o deploy de novo sozinho.

No plano free, o servidor hiberna depois de ~15 min sem uso, e o primeiro acesso leva até ~1 min para carregar.
**Em dia de evento**, abra a sala alguns minutos antes e evite fazer deploy, porque reiniciar encerra as salas
(o estado fica só em memória).
