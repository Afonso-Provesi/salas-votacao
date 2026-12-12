# Arquitetura — Salas de Votação Síncrona em Tempo Real

> Documento de decisões técnicas, modelagem, riscos e plano de implementação/validação.
> Público-alvo: quem mantém o projeto. O código segue exatamente os contratos descritos aqui;
> a fonte da verdade executável é `packages/shared/src`.

---

## 1. Decisões em uma página

| Tema | Decisão | Por quê |
|---|---|---|
| Linguagem | TypeScript ponta a ponta (monorepo npm workspaces) | Um único pacote `@salas/shared` define tipos, schemas e o reducer usados pelos dois lados: o contrato não diverge. |
| Front-end | React 19 + Vite, CSS puro; o build é servido pelo próprio servidor Node | Um único serviço no Render, mesma origem: zero configuração de URL/CORS. Dá para separar em site estático depois (`SERVE_CLIENT=false` + `CLIENT_ORIGIN`/`VITE_SERVER_URL`). |
| Back-end | Node 20+, `node:http` + Socket.IO 4, uma instância | Socket.IO traz ack com callback, salas (rooms), reconexão e heartbeat prontos; `node:http` puro basta para 3 rotas. |
| Persistência | **Somente memória** (decisão do produto) | Uso entre amigos; o reinício do serviço encerra as salas. Eventos personalizados sobrevivem fora do servidor como **JSON exportado**. |
| Sincronização | Snapshot na entrada + deltas versionados (`state_version`) | Sem polling. Carga única e depois só o que mudou; lacunas são detectadas e corrigidas com `room:resync`. |
| Autoridade | Servidor autoritativo; cliente só envia intenções | Toda regra (fase, permissão, voto válido, trava) é validada no servidor. |
| Identidade | `session_token` opaco por jogador e por sala, guardado no `localStorage` | Reconexão sem conta/login. O `player_id` público é distinto do token (o token nunca vaza para outros clientes). |
| Busca do host | Fuse.js no cliente sobre o JSON do evento já carregado, com texto normalizado e `aliases` | Zero custo de servidor; funciona offline depois do snapshot. |
| Imagens | Só `https://`; proxy de redimensionamento opcional (wsrv.nl) + fallback gerado | O servidor não baixa imagens (protege a CPU/memória do plano free e evita SSRF). |

---

## 2. Visão geral

```mermaid
flowchart LR
  subgraph Render
    W[Web Service Node<br/>apps/server<br/>site estático + HTTP + Socket.IO<br/>estado em memória]
  end
  B1[Navegador do host] -- HTML/JS --> W
  B2[Navegador do jogador] -- HTML/JS --> W
  B1 <-- WebSocket: snapshot + deltas --> W
  B2 <-- WebSocket: snapshot + deltas --> W
  B1 -- GET /api/catalog, /health --> W
  B1 -. imagens redimensionadas .-> P[(Proxy de imagem<br/>opcional)]
```

### Camadas do servidor

```
apps/server/src
├── config.ts                 # env + defaults
├── catalog.ts                # carrega/valida packages/shared/catalog/*.json no boot
├── domain/                   # PURO: sem socket.io, sem timers reais (relógio injetável)
│   ├── room.ts               # estado autoritativo + regras; cada mutação retorna DeltaOp[]
│   └── roomManager.ts        # ciclo de vida das salas, códigos, varredura (sweep) de expiração
├── transport/
│   ├── schemas.ts            # zod dos payloads de entrada
│   └── socketHandlers.ts     # valida → autoriza → chama domínio → emite 1 DeltaBatch por ação
├── security/
│   ├── rateLimit.ts          # token bucket por socket e por IP
│   └── password.ts           # scrypt + timingSafeEqual
└── index.ts                  # http server, rotas, Socket.IO, shutdown
```

A separação domínio/transporte permite testar todas as regras sem rede, com relógio falso, e
deixa a troca de transporte (por exemplo, `ws` puro) restrita a uma camada.

### Camadas do cliente

```
apps/client/src
├── realtime/   # socket tipado, store (useSyncExternalStore), reconexão, "acordar servidor"
├── screens/    # Home, Sala, Final
├── components/ # cards de indicado, imagem com fallback, painel do host, editor de evento, import de cédula
└── lib/        # mensagens de erro, utilidades
```

---

## 3. Domínio e máquina de estados

### Entidades (servidor)

- **Room**: `code`, `passwordHash?`, `phase`, `hostId`, `players`, `event` (+ índice), `focusCategoryId`,
  `votes: Map<categoryId, Map<playerId, nomineeId>>`, `revealed`, `winners`, `bannedTokens`, `stateVersion`.
- **Player**: `id` (público), `name`, `color`, `joinedAt`, `sessionToken` (privado), `connected`, `disconnectedAt`.

### Fases

```mermaid
stateDiagram-v2
  [*] --> lobby
  lobby --> category_focus: host:focus
  category_focus --> category_focus: host:focus (qualquer categoria)
  category_focus --> reveal_votes: host:reveal
  reveal_votes --> winner_selected: host:winner
  reveal_votes --> category_focus: host:focus
  winner_selected --> category_focus: host:focus
  winner_selected --> reveal_votes: host:reveal (outra categoria)
  category_focus --> lobby: host:lobby
  reveal_votes --> lobby: host:lobby
  winner_selected --> lobby: host:lobby
  category_focus --> finished: host:finish
  reveal_votes --> finished: host:finish
  winner_selected --> finished: host:finish
  lobby --> finished: host:finish
  finished --> lobby: host:lobby (reabrir)
```

| Ação | Quem | Fases permitidas | Efeito |
|---|---|---|---|
| `host:set_event` | host | `lobby` | troca o evento, zera votos/revelações/vencedores |
| `host:focus` | host | todas exceto `finished` | foco em **qualquer** categoria (não linear), inclusive já revelada |
| `host:reveal` | host | `category_focus`, `reveal_votes`, `winner_selected` | trava a categoria e publica os votos; idempotente |
| `host:winner` | host | categoria já revelada | marca/desmarca o vencedor |
| `host:finish` | host | todas | revela o que faltar e encerra (placar) |
| `vote:cast` / `vote:import` | qualquer jogador | todas exceto `finished` | só em categoria **não revelada** |

**Invariantes**
1. Votos alheios nunca saem do servidor antes de a categoria ser revelada; antes disso, só “quem já votou”.
2. Uma categoria revelada é imutável para votos (`category_locked`).
3. Vencedor só existe em categoria revelada.
4. Toda mutação visível gera **exatamente um** `DeltaBatch` com `v = state_version + 1`; ações sem efeito
   público (ex.: trocar de indicado já tendo votado) não incrementam a versão.

---

## 4. Contratos JSON (portabilidade)

### 4.1 Evento (`schema_version: 1`)

```jsonc
{
  "schema_version": 1,          // formato do arquivo; muda só com quebra de compatibilidade
  "id": "tga-2026",             // slug estável do evento
  "event_version": 1,           // revisão do conteúdo; incrementar a cada edição
  "name": "The Game Awards",
  "edition": "2026",
  "official": true,             // forçado pelo servidor: true no catálogo, false em personalizados
  "categories": [
    {
      "id": "game-of-the-year", // estável; nunca reaproveitar para outra categoria
      "name": "Game of the Year",
      "aliases": ["GOTY", "Jogo do Ano"],
      "order": 0,               // ordem da transmissão (o host pode ignorar)
      "nominees": [
        { "id": "hades-ii", "name": "Hades II", "subtitle": "Supergiant Games",
          "aliases": ["Hades 2"], "image_url": "https://..." }
      ]
    }
  ]
}
```

Regras de validação (zod, em `packages/shared/src/event.ts`): IDs `^[a-z0-9](-?[a-z0-9])*$` até 64 chars, sem duplicata
de categoria no evento nem de indicado na categoria; 1–60 categorias; 2–12 indicados; textos sanitizados
(remove caracteres de controle/bidi) e limitados; `image_url` só `https://` ou caminho relativo; JSON ≤ 256 KB.

**Versionamento:** `schema_version` é o formato; `event_version` é o conteúdo. Uma cédula exportada carrega os dois,
e o importador avisa quando divergem, mas ainda tenta vincular.

### 4.2 Cédula do jogador

```jsonc
{
  "schema_version": 1, "kind": "ballot",
  "event_id": "tga-2026", "event_version": 1,
  "player_name": "Afonso", "exported_at": "2026-12-12T20:00:00Z",
  "votes": [
    { "category_id": "game-of-the-year", "nominee_id": "hades-ii",
      "category_name": "Game of the Year", "nominee_name": "Hades II" }
  ]
}
```

**Vinculação** (`matchBallot`), por voto, para categoria e depois para indicado:
1. `id` exato →
2. nome normalizado exato (sem acento/pontuação/caixa) →
3. alias exato →
4. aproximado: Levenshtein limitado (até 3 edições, proporcional ao tamanho) ou prefixo, **somente se houver um único melhor candidato**;
   empate vira `ambiguous`.

O relatório traz `status`: **full** (tudo por id/nome/alias), **partial** (algo não casou ou exigiu aproximação → `needs_review`)
ou **invalid** (nada casou), além de `event_mismatch`, `version_mismatch`, os não casados com o motivo e as categorias que
ficarão sem voto. O cliente mostra o relatório **antes** de confirmar e o servidor revalida item a item no `vote:import`
(categorias reveladas são rejeitadas).

---

### 4.3 Catálogo oficial: crawler

`tools/crawler/crawler.py` (Python + BeautifulSoup) gera o JSON de evento a partir das páginas da Wikipedia, que são
mais estáveis que os sites oficiais montados por JavaScript. O crawler roda **offline**, fora do servidor: pelo terminal
ou por um workflow manual do GitHub Actions que abre um PR. Ele preserva IDs e imagens de execuções anteriores
(identificadores estáveis) e o resultado é validado com o mesmo schema zod (`npm run catalog:validate`). O servidor só lê
os JSON versionados no repositório: nenhuma requisição externa em produção.

## 5. Protocolo em tempo real

### 5.1 Ciclo

```mermaid
sequenceDiagram
  participant C as Cliente
  participant S as Servidor
  C->>S: GET /health (acorda o Render se hibernado)
  C->>S: room:join {code, name, password?, session_token?}
  S-->>C: ack {session_token, snapshot(v=12)}
  Note over C: estado local = snapshot
  S-->>C: room:delta {v:13, ops:[voted]}
  S-->>C: room:delta {v:14, ops:[revealed, phase]}
  Note over C: chega v:16 (perdeu v:15) → lacuna
  C->>S: room:resync
  S-->>C: ack {snapshot(v=16)}
```

### 5.2 Regras do cliente ao receber `room:delta`
- `v <= local` → duplicado, ignora.
- `v == local + 1` → aplica com `applyDeltaBatch` (função pura compartilhada).
- `v > local + 1` → **lacuna**: dispara um único `room:resync` (deduplicado) e substitui o estado.
- Reconexão do socket → refaz `room:join` com `session_token` e recebe snapshot novo.

### 5.3 Operações de delta

`player_joined`, `player_updated`, `player_left{reason}`, `host_changed`, `phase{phase, focus_category_id}`,
`voted{category_id, player_id, has_vote}`, `revealed{category_id, votes}`, `winner{category_id, nominee_id|null}`,
`event_changed{event}`.

Votos próprios são privados: chegam no ack de `vote:cast`/`vote:import` e no snapshot (`you.votes`), nunca em delta.
Isso mantém um único fluxo de versões igual para todos os jogadores da sala.

### 5.4 Requisição/resposta
Toda ação usa **ack do Socket.IO** com `{ ok: true, ... } | { ok: false, error: ErrorCode, message?, details? }`.
O cliente aplica timeout (8 s). O servidor garante uma resposta por ack, mesmo em exceção (`internal`).

**Custo de rede (ordem de grandeza):** um snapshot do TGA completo fica em ~15–30 KB (sem imagens); um delta típico, < 200 bytes.
Com 20 jogadores e um voto por segundo, são ~4 KB/s de saída: irrelevante para o plano free.

---

## 6. Resiliência e casos de borda

| Situação | Comportamento |
|---|---|
| Queda de rede / F5 | O jogador fica `connected=false`; vaga e votos preservados por `PLAYER_GRACE_MS` (10 min). Volta com o `session_token` do `localStorage`. |
| Duas abas com o mesmo token | Vale a última; o socket antigo é desconectado. |
| Saída voluntária | Remove o jogador; votos não revelados são descartados, os revelados ficam no histórico. |
| Host some | Depois de `HOST_GRACE_MS` (60 s) desconectado, a liderança passa ao jogador conectado mais antigo. |
| Transferência voluntária | `host:transfer`. |
| Expulsão | `room:kicked` ao alvo, que é removido e tem o token banido daquela sala. **Limitação:** limpar o `localStorage` gera nova identidade; para um grupo de amigos isso basta (ver §10). |
| Sala vazia | Destruída depois de `ROOM_IDLE_TTL_MS` (15 min) sem ninguém conectado; saída explícita do último a destrói na hora. |
| Reinício do servidor (deploy/hibernação) | `SIGTERM` → `room:closed{server_restart}` a todos. As salas se perdem (decisão do produto); o cliente explica e oferece criar de novo. |
| Lacuna de versão | `room:resync`. |

As expirações rodam em uma **varredura periódica** (~5 s) com relógio injetável, em vez de um `setTimeout` por jogador:
é mais previsível, barato e testável.

---

## 7. Segurança e governança

- **Validação na borda:** todo payload passa por zod no servidor; tamanho máximo de mensagem Socket.IO = 300 KB;
  JSON de evento ≤ 256 KB; cédula ≤ 64 KB; limites de entidades (categorias, indicados, aliases, jogadores, salas).
- **Autorização:** ações `host:*` exigem `socket → player → room.hostId`. Nunca confiar em `player_id` enviado pelo cliente para identificar quem age.
- **Sanitização:** textos passam por `sanitizeDisplayText` (remove controle/bidi/zero-width); o React escapa na renderização;
  nada de `dangerouslySetInnerHTML`.
- **Senha da sala:** `scrypt` com salt e comparação em tempo constante; limite de tentativas por IP.
- **Rate limiting:** token bucket por socket (≈15 ev/s, burst 30); `room:create` 5/min por IP; tentativas de join/senha 10/min por IP;
  abuso contínuo desconecta. Atrás do proxy do Render, o IP vem do último valor de `X-Forwarded-For`, o que o proxy acrescenta (`TRUST_PROXY=true`). Handshakes com `Origin` fora de `CLIENT_ORIGIN` são recusados e há limite de conexões por IP.
- **CORS:** HTTP e Socket.IO restritos a `CLIENT_ORIGIN`.
- **Imagens:** só `https`; `referrerPolicy="no-referrer"`, `loading="lazy"`, caixa de proporção fixa (sem *layout shift*);
  proxy de redimensionamento configurável (`VITE_IMAGE_PROXY`, padrão wsrv.nl em WebP) → URL original → fallback gerado
  (gradiente determinístico + iniciais). O servidor **não** busca URLs de terceiros (evita SSRF e consumo de banda/CPU).
- **Logs:** JSON de uma linha, sem tokens nem senhas.
- **Privacidade:** não há contas nem dados pessoais além do apelido; nada é persistido.

---

## 8. Render: restrições e adaptações

| Restrição | Adaptação |
|---|---|
| **Hibernação** do web service free após ~15 min sem tráfego; o primeiro acesso leva de 30 a 60 s | O primeiro acesso já acorda o serviço (o Render segura a requisição até ele subir); depois disso o cliente ainda confere `GET /health` antes de conectar o WebSocket. |
| Disco efêmero / reinícios em deploy | Estado só em memória (aceito); eventos personalizados são exportados em JSON pelo host. |
| 512 MB de RAM / CPU compartilhada | Sem processamento de imagem no servidor; limites de salas/jogadores/payload; estruturas `Map` indexadas; varredura O(salas). Estimativa: < 50 KB por sala com o TGA completo, logo 200 salas ≈ 10 MB. |
| WebSocket atrás do proxy do Render | Suportado; o cliente usa `transports: ['websocket']` (sem *long-polling*, sem *sticky sessions*). Heartbeat do Socket.IO mantém a conexão viva. |
| Uma instância | Requisito para estado em memória. Escalar horizontalmente exigiria Redis (adapter + estado), fora do escopo. |

O blueprint `render.yaml` cria um único serviço, sem variáveis a configurar. Handshakes WebSocket só são aceitos da mesma origem (ou das listadas em `CLIENT_ORIGIN`).

---

## 9. Testes

| Nível | O quê | Onde |
|---|---|---|
| Unidade (shared) | normalização, schema do evento, matching de cédula, reducer (ordem/duplicado/lacuna), placar | `packages/shared/test` |
| Domínio (server) | regras de fase/permissão/trava; grace, transferência de host e TTL com relógio falso; **teste de sequência**: aplicar todos os deltas sobre o snapshot inicial ≡ snapshot novo | `apps/server/test` |
| Integração (server) | servidor real em porta efêmera + 2–3 `socket.io-client`: senha, votos, revelação, reconexão, kick/ban, transferência, payload inválido | `apps/server/test` |
| Cliente | store: aplicação de deltas e um único resync em lacuna | `apps/client` |
| Ponta a ponta | Playwright com dois contextos de navegador (criar, entrar, votar, revelar) | smoke manual/automatizado |

---

## 10. Riscos operacionais

| Risco | Impacto | Mitigação |
|---|---|---|
| Hibernação no meio do evento | Sala perdida se o serviço reiniciar | Com tráfego WebSocket ativo o serviço não hiberna. Para o dia do evento, considere o plano pago (US$ 7/mês) ou um ping externo a `/health`. |
| Deploy durante o evento | Todas as salas encerram | Não fazer deploy em dia de evento (desative o auto-deploy). |
| Banimento contornável | Expulso volta com outro nome | Aceitável entre amigos; para o público: identidade por conta ou *fingerprint* + ban por IP (com cuidado com NAT compartilhado). |
| Imagens de terceiros quebram ou são bloqueadas | Visual pior | Proxy + fallback gerado; no catálogo oficial, preferir imagens hospedadas no próprio site estático (`/images/...`). |
| Dependência do proxy público de imagem | Indisponibilidade ou limites | Configurável e desativável (`VITE_IMAGE_PROXY=`); fallback para a URL original. |
| Abuso público (spam de salas) | Memória/CPU | Limites globais e por IP, `MAX_ROOMS`, TTL. Antes de abrir ao público: captcha leve na criação de sala e métricas. |
| Divergência de estado | UI errada | Reducer compartilhado + teste de sequência + resync automático em lacuna. |

---

## 11. Sequência de implementação e validação em fases

**Fase 0 — Fundação (feita):** monorepo, `@salas/shared` (schemas, protocolo, reducer, matching) com testes.

**Fase 1 — Núcleo do servidor:** domínio `Room` + `RoomManager` puros com testes; handlers Socket.IO; HTTP de catálogo/health.
*Pronto quando:* testes de domínio e de integração passam.

**Fase 2 — Cliente mínimo jogável:** home (criar/entrar), sala com foco, voto, revelação e vencedor; reconexão.
*Pronto quando:* dois navegadores completam uma categoria do começo ao fim.

**Fase 3 — Recursos do host e portabilidade:** busca fuzzy, navegação não linear, editor de evento, import/export de evento e cédula,
kick/transfer, placar final.

**Fase 4 — Endurecimento:** rate limits, limites de payload, mensagens de erro, acessibilidade, fallback de imagens, testes E2E.

**Fase 5 — Validação fechada (amigos):** deploy no Render; ensaio com 3–5 pessoas em redes diferentes (4G + Wi-Fi), forçando quedas
(modo avião), F5, troca de host, expulsão; medir o tempo de *cold start* e o uso de memória no painel do Render.

**Fase 6 — Abertura pública (futuro):** plano sem hibernação, captcha/limites mais rígidos, observabilidade (métricas de salas/conexões),
política de privacidade, página de status.

---

## 12. Evoluções possíveis
- Persistência opcional (Supabase/Postgres) para eventos personalizados compartilháveis por link.
- Modo “telão” (somente leitura, para TV/projetor).
- Pesos por categoria no placar; palpites com confiança.
- Internacionalização (os `aliases` já carregam termos em PT-BR).
