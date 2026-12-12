# Salas de Votação 🏆

Salas de votação síncrona em tempo real, no estilo de premiações transmitidas ao vivo (referência: **The Game Awards**).
Um host cria a sala e compartilha o código; os amigos entram e votam pelo celular enquanto assistem. O host conduz
a apresentação em qualquer ordem: foca uma categoria, revela os votos (os avatares aparecem sobre os indicados) e marca o vencedor.
No final aparece o placar de acertos.

- **Catálogo oficial:** The Game Awards 2026 completo (31 categorias), em `packages/shared/catalog/`.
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
render.yaml       blueprint do Render (2 serviços)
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

1. No Render, use **New → Blueprint** e aponte para este repositório (ele lê o `render.yaml`).
2. Depois do primeiro deploy, configure:
   - `CLIENT_ORIGIN` no serviço **salas-votacao-server** = URL do site estático;
   - `VITE_SERVER_URL` no site **salas-votacao** = URL do servidor. Em seguida, rode um *Manual Deploy* do site.
3. No plano free, o servidor hiberna depois de ~15 min sem uso. O app mostra "Acordando o servidor…" e a primeira conexão
   leva até ~1 min. **Em dia de evento**, abra a sala alguns minutos antes e evite fazer deploy, porque reiniciar encerra as salas
   (o estado fica só em memória).
