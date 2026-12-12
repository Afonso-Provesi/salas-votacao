#!/usr/bin/env python3
"""
Crawler de premiações oficiais -> JSON de evento do app (schema_version 1).

Fonte: páginas da Wikipedia em inglês ("The Game Awards 2026", "98th Academy Awards"...).
Os sites oficiais são renderizados por JavaScript e mudam de layout todo ano; a Wikipedia
usa a mesma tabela de indicados há muitos anos e tem API pública. O HTML é obtido pela
API REST da Wikimedia e analisado com BeautifulSoup.

Uso:
    python tools/crawler/crawler.py tga 2026
    python tools/crawler/crawler.py oscar 2026          # 98ª cerimônia (ano da cerimônia)
    python tools/crawler/crawler.py page "Golden_Globe_Awards_2026" --id globo-de-ouro-2026 --name "Golden Globes"
    python tools/crawler/crawler.py tga 2026 --html pagina_salva.html   # sem rede

Saída padrão: packages/shared/catalog/<id>.json. IDs de categorias/indicados de um
arquivo já existente são preservados (identificadores estáveis), e event_version só sobe
quando o conteúdo muda. Depois rode `npm run catalog:validate` para validar com o schema zod.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

try:
    from bs4 import BeautifulSoup, Tag
except ImportError:  # pragma: no cover
    sys.exit("Instale as dependências: pip install -r tools/crawler/requirements.txt")

ROOT = Path(__file__).resolve().parents[2]
CATALOG_DIR = ROOT / "packages" / "shared" / "catalog"
USER_AGENT = "salas-votacao-crawler/0.1 (https://github.com/Afonso-Provesi/salas-votacao)"
WIKI_REST = "https://{lang}.wikipedia.org/api/rest_v1/page/html/{title}"

# Limites espelhados de packages/shared/src/constants.ts
CATEGORIES_MAX = 60
NOMINEES_MIN = 2
NOMINEES_MAX = 12
NAME_MAX = 120
ALIAS_MAX = 60
ALIASES_MAX = 10
ID_MAX = 64

# ---------------------------------------------------------------------------
# Presets
# ---------------------------------------------------------------------------


def ordinal(n: int) -> str:
    if 10 <= n % 100 <= 20:
        suf = "th"
    else:
        suf = {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suf}"


@dataclass
class Preset:
    page: str
    id: str
    name: str
    edition: str
    description: str
    locale: str = "en"


def preset_for(kind: str, year: int) -> Preset:
    if kind == "tga":
        return Preset(
            page=f"The_Game_Awards_{year}",
            id=f"tga-{year}",
            name="The Game Awards",
            edition=str(year),
            description=f"Indicados oficiais do The Game Awards {year}.",
        )
    if kind == "oscar":
        n = year - 1928  # 1ª cerimônia em 1929; 98ª em 2026
        return Preset(
            page=f"{ordinal(n)}_Academy_Awards",
            id=f"oscar-{year}",
            name="Oscar",
            edition=str(year),
            description=f"Indicados ao Oscar {year} ({n}ª cerimônia do Academy Awards).",
        )
    raise ValueError(f"preset desconhecido: {kind}")


# Traduções PT-BR e siglas usadas como aliases de busca.
CATEGORY_ALIASES: dict[str, list[str]] = {
    # The Game Awards
    "game of the year": ["GOTY", "Jogo do Ano"],
    "best game direction": ["Melhor Direção de Jogo", "Direção"],
    "best narrative": ["Melhor Narrativa", "História", "Roteiro"],
    "best art direction": ["Melhor Direção de Arte", "Arte"],
    "best score and music": ["Melhor Trilha Sonora", "Trilha", "Música", "OST"],
    "best audio design": ["Melhor Design de Áudio", "Áudio", "Som"],
    "best performance": ["Melhor Atuação", "Atuação"],
    "innovation in accessibility": ["Inovação em Acessibilidade", "Acessibilidade"],
    "games for impact": ["Jogos de Impacto", "Impacto"],
    "best ongoing game": ["Melhor Jogo Contínuo", "Live Service", "Jogo como Serviço"],
    "best community support": ["Melhor Suporte à Comunidade", "Comunidade"],
    "best independent game": ["Melhor Jogo Independente", "Indie"],
    "best debut indie game": ["Melhor Estreia Indie", "Estreia Indie"],
    "best mobile game": ["Melhor Jogo Mobile", "Celular", "Mobile"],
    "best vr ar game": ["Melhor Jogo de VR/AR", "VR", "Realidade Virtual"],
    "best action game": ["Melhor Jogo de Ação", "Ação"],
    "best action adventure game": ["Melhor Jogo de Ação e Aventura", "Ação e Aventura"],
    "best rpg": ["Melhor RPG", "RPG"],
    "best role playing game": ["Melhor RPG", "RPG"],
    "best fighting game": ["Melhor Jogo de Luta", "Luta"],
    "best family game": ["Melhor Jogo para a Família", "Família"],
    "best sim strategy game": ["Melhor Jogo de Simulação/Estratégia", "Estratégia", "Simulação"],
    "best sports racing game": ["Melhor Jogo de Esporte/Corrida", "Esporte", "Corrida"],
    "best multiplayer game": ["Melhor Multiplayer", "Multijogador"],
    "best adaptation": ["Melhor Adaptação", "Adaptação"],
    "most anticipated game": ["Jogo Mais Aguardado", "Mais Aguardado"],
    "content creator of the year": ["Criador de Conteúdo do Ano", "Streamer"],
    "best esports game": ["Melhor Jogo de Esports", "Esports"],
    "best esports athlete": ["Melhor Atleta de Esports", "Atleta"],
    "best esports team": ["Melhor Time de Esports", "Time"],
    "players voice": ["Voz dos Jogadores", "Voto Popular"],
    "best user creation": ["Melhor Criação de Usuário", "Mod"],
    # Oscar
    "best picture": ["Melhor Filme", "Filme"],
    "best directing": ["Melhor Direção", "Diretor"],
    "best actor in a leading role": ["Melhor Ator", "Ator"],
    "best actress in a leading role": ["Melhor Atriz", "Atriz"],
    "best actor in a supporting role": ["Melhor Ator Coadjuvante", "Ator Coadjuvante"],
    "best actress in a supporting role": ["Melhor Atriz Coadjuvante", "Atriz Coadjuvante"],
    "best writing original screenplay": ["Melhor Roteiro Original", "Roteiro Original"],
    "best writing adapted screenplay": ["Melhor Roteiro Adaptado", "Roteiro Adaptado"],
    "best music original score": ["Melhor Trilha Sonora Original", "Trilha"],
    "best music original song": ["Melhor Canção Original", "Canção"],
    "best director": ["Melhor Direção", "Diretor"],
    "best actor": ["Melhor Ator", "Ator"],
    "best actress": ["Melhor Atriz", "Atriz"],
    "best supporting actor": ["Melhor Ator Coadjuvante", "Ator Coadjuvante"],
    "best supporting actress": ["Melhor Atriz Coadjuvante", "Atriz Coadjuvante"],
    "best original screenplay": ["Melhor Roteiro Original", "Roteiro Original"],
    "best adapted screenplay": ["Melhor Roteiro Adaptado", "Roteiro Adaptado"],
    "best animated feature film": ["Melhor Animação", "Animação"],
    "best animated feature": ["Melhor Animação", "Animação"],
    "best international feature film": ["Melhor Filme Internacional", "Filme Estrangeiro", "Internacional"],
    "best documentary feature film": ["Melhor Documentário", "Documentário"],
    "best documentary short film": ["Melhor Documentário em Curta-Metragem"],
    "best live action short film": ["Melhor Curta-Metragem", "Curta"],
    "best animated short film": ["Melhor Curta de Animação"],
    "best original score": ["Melhor Trilha Sonora Original", "Trilha"],
    "best original song": ["Melhor Canção Original", "Canção"],
    "best sound": ["Melhor Som", "Som"],
    "best production design": ["Melhor Design de Produção", "Direção de Arte"],
    "best cinematography": ["Melhor Fotografia", "Fotografia"],
    "best makeup and hairstyling": ["Melhor Maquiagem e Penteado", "Maquiagem"],
    "best costume design": ["Melhor Figurino", "Figurino"],
    "best film editing": ["Melhor Montagem", "Edição", "Montagem"],
    "best visual effects": ["Melhores Efeitos Visuais", "Efeitos Visuais", "VFX"],
    "best casting": ["Melhor Elenco", "Elenco", "Escolha de Elenco"],
}

# ---------------------------------------------------------------------------
# Texto
# ---------------------------------------------------------------------------

DAGGERS = "‡†*§"
SEPARATORS = (" – ", " — ", " - ")


def normalize(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def slugify(s: str) -> str:
    slug = normalize(s).replace(" ", "-")[:ID_MAX].strip("-")
    return slug or "item"


def clean(s: str) -> str:
    s = re.sub(r"\[[^\]]{1,12}\]", "", s)  # referências [1], [a], [note 2]
    s = s.translate({ord(c): None for c in DAGGERS})
    s = re.sub(r"[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]", "", s)
    return re.sub(r"\s+", " ", s).strip(" ,;")


def cap(s: str, n: int) -> str:
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


ROMAN = {"II": "2", "III": "3", "IV": "4", "V": "5", "VI": "6", "VII": "7", "VIII": "8", "IX": "9", "X": "10"}


def nominee_aliases(name: str) -> list[str]:
    out: list[str] = []
    words = name.split()
    # Algarismos romanos -> arábicos ("Hades II" -> "Hades 2")
    swapped = [ROMAN.get(w.strip(":,"), w) for w in words]
    if swapped != words:
        out.append(" ".join(swapped))
    # Subtítulo depois de ":" ("Hollow Knight: Silksong" -> "Silksong")
    if ":" in name:
        head, tail = (p.strip() for p in name.split(":", 1))
        if len(tail) >= 4:
            out.append(tail)
        if len(head) >= 4 and len(tail.split()) <= 4:
            out.append(head)
    # Sigla para títulos longos ("Grand Theft Auto VI" -> "GTA VI")
    main_title = name.split(":", 1)[0]
    letters = [w for w in main_title.split() if w and w[0].isalpha() and w[0].isupper()]
    if len(letters) >= 3:
        tail_num = [w for w in words if w in ROMAN or w.isdigit()]
        sig = "".join(w[0] for w in letters if w not in ROMAN)
        if 3 <= len(sig) <= 6:
            out.append(sig + (" " + tail_num[-1] if tail_num else ""))
    seen, result = {normalize(name)}, []
    for a in out:
        a = cap(a, ALIAS_MAX)
        if normalize(a) and normalize(a) not in seen:
            seen.add(normalize(a))
            result.append(a)
    return result[:ALIASES_MAX]


# ---------------------------------------------------------------------------
# Parsing
# ---------------------------------------------------------------------------


@dataclass
class Nominee:
    name: str
    subtitle: str | None = None
    winner: bool = False


@dataclass
class Category:
    name: str
    nominees: list[Nominee] = field(default_factory=list)


def _direct_items(ul: Tag) -> list[Tag]:
    return [li for li in ul.find_all("li", recursive=False)]


def _strip_nested_lists(li: Tag) -> Tag:
    clone = BeautifulSoup(str(li), "html.parser").li
    assert clone is not None
    for sub in clone.find_all(["ul", "ol"]):
        sub.decompose()
    for sup in clone.find_all("sup"):
        sup.decompose()
    return clone


def parse_nominee(li: Tag) -> Nominee | None:
    item = _strip_nested_lists(li)
    raw = item.get_text("", strip=False)
    winner = "‡" in raw or item.find(["b", "strong"]) is not None and _bold_covers_title(item)
    text = clean(raw)
    if not text:
        return None
    name, subtitle = text, None
    for sep in SEPARATORS:
        if sep in text:
            name, subtitle = (p.strip() for p in text.split(sep, 1))
            break
    else:
        # Sem separador: título costuma ser o primeiro link/itálico.
        first = item.find(["i", "a"])
        if first is not None:
            title = clean(first.get_text(" ", strip=True))
            rest = text[len(title) :].strip() if title else ""
            if title and text.startswith(title) and len(rest) > 2 and not rest.startswith("("):
                name, subtitle = title, text[len(title) :].strip(" ,;()")
    name, subtitle = refine(name, subtitle)
    if not name:
        return None
    return Nominee(name=cap(name, NAME_MAX), subtitle=cap(subtitle, NAME_MAX) if subtitle else None, winner=winner)


def _join(*parts: str | None) -> str | None:
    vals = [p for p in parts if p]
    return " — ".join(vals) if vals else None


def refine(name: str, subtitle: str | None) -> tuple[str, str | None]:
    """Deixa o nome curto e reconhecível; o resto vai para o subtítulo."""
    # Canção: '"Golden" from KPop Demon Hunters' -> "Golden" / "KPop Demon Hunters — créditos".
    m = re.match(r'^["“](.+?)["”]\s+from\s+(.+)$', name)
    if m:
        return m.group(1).strip(), _join(m.group(2).strip(), subtitle)
    # Apelido entre aspas (esports): 'Jung "Chovy" Ji-hoon' -> "Chovy" / "Jung Ji-hoon".
    m = re.match(r'^(.*?)\s*["“]([^"”]{2,30})["”]\s*(.*)$', name)
    if m and (m.group(1) or m.group(3)):
        full = " ".join(p for p in (m.group(1).strip(), m.group(3).strip()) if p)
        return m.group(2).strip(), _join(full, subtitle)
    # Atuação: "Manni L. Perez as Lucia Caminos" -> "Manni L. Perez" / "Lucia Caminos — Jogo".
    m = re.match(r"^(.{3,40}?) as (.{2,60})$", name)
    if m and len(m.group(1).split()) <= 4:
        return m.group(1).strip(), _join(m.group(2).strip(), subtitle)
    # Descritor entre parênteses: "Resident Evil (feature film)",
    # "Sentimental Value (Norway) in Norwegian, Swedish, and English".
    m = re.match(r"^(.{2,}?)\s*\(([^()]{2,40})\)\s*(.*)$", name)
    if m:
        return m.group(1).strip(), _join(m.group(2).strip(), m.group(3).strip() or None, subtitle)
    return name.strip(' "“”'), subtitle


def _bold_covers_title(item: Tag) -> bool:
    b = item.find(["b", "strong"])
    if b is None:
        return False
    return clean(item.get_text("", strip=False)).startswith(clean(b.get_text("", strip=False))[:20])


def _category_title(cell: Tag) -> str | None:
    """Formato antigo: <div><b>Best Picture</b></div> dentro da célula, antes da lista."""
    for el in cell.children:
        if not isinstance(el, Tag):
            continue
        if el.name in ("ul", "ol"):
            break
        text = clean(el.get_text(" ", strip=True))
        if text:
            return text
    return None


def _top_list(cell: Tag) -> Tag | None:
    for ul in cell.find_all("ul"):
        if ul.find_parent("ul") is None or ul.find_parent("ul").find_parent(["td", "th"]) is not cell:
            if ul.find_parent(["td", "th"]) is cell:
                return ul
    return None


def _nominee_items(ul: Tag) -> list[Tag]:
    """
    Formatos de lista na Wikipedia (todos cobertos):
      - plano: <ul><li>A</li><li>B</li>…</ul> (antes da cerimônia / páginas antigas);
      - vencedor no topo: <ul><li>VENCEDOR ‡<ul><li>B</li><li>C</li></ul></li></ul>;
      - empate: <ul><li>V1 ‡</li><li>V2 ‡<ul><li>C</li>…</ul></li></ul>.
    """
    out: list[Tag] = []
    for li in _direct_items(ul):
        out.append(li)
        nested = li.find("ul")
        if nested is not None:
            out.extend(_direct_items(nested))
    return out


def parse_categories(html: str) -> list[Category]:
    soup = BeautifulSoup(html, "html.parser")
    for junk in soup.find_all(["style", "script", "link", "sup"]):
        junk.decompose()  # CSS de templates, notas [1] / [j]
    cats: list[Category] = []
    seen: set[str] = set()
    for table in soup.select("table.wikitable"):
        headers: list[str] = []
        for tr in table.find_all("tr"):
            if tr.find_parent("table") is not table:
                continue
            cells = tr.find_all(["th", "td"], recursive=False)
            if cells and all(c.name == "th" for c in cells):
                # Formato atual: linha de <th> com os nomes, linha seguinte com as listas.
                headers = []
                for c in cells:
                    headers.extend([clean(c.get_text(" ", strip=True))] * int(c.get("colspan", 1) or 1))
                continue
            col = 0
            for cell in cells:
                span = int(cell.get("colspan", 1) or 1)
                ul = _top_list(cell)
                if ul is not None:
                    title = _category_title(cell) or (headers[col] if col < len(headers) else None)
                    nominees = [n for n in (parse_nominee(li) for li in _nominee_items(ul)) if n]
                    key = normalize(title or "")
                    if title and len(title) <= NAME_MAX and len(nominees) >= NOMINEES_MIN and key not in seen:
                        seen.add(key)
                        cats.append(Category(name=title, nominees=nominees[:NOMINEES_MAX]))
                col += span
    return cats[:CATEGORIES_MAX]


# ---------------------------------------------------------------------------
# Montagem do evento (com IDs estáveis)
# ---------------------------------------------------------------------------


def _unique(base: str, used: set[str]) -> str:
    cand, i = base, 2
    while cand in used:
        suffix = f"-{i}"
        cand = base[: ID_MAX - len(suffix)].rstrip("-") + suffix
        i += 1
    used.add(cand)
    return cand


def build_event(preset: Preset, cats: list[Category], previous: dict | None = None) -> tuple[dict, dict[str, str]]:
    """Retorna (evento, vencedores {category_id: nominee_id})."""
    prev_cats: dict[str, dict] = {}
    for c in (previous or {}).get("categories", []):
        for key in [c["name"], *c.get("aliases", []), *CATEGORY_ALIASES.get(normalize(c["name"]), [])]:
            prev_cats.setdefault(normalize(key), c)
    # Mesmo jogo/filme deve ter o mesmo id em todas as categorias.
    prev_nominee_ids: dict[str, str] = {}
    for c in (previous or {}).get("categories", []):
        for n in c["nominees"]:
            prev_nominee_ids.setdefault(normalize(n["name"]), n["id"])

    used_cat: set[str] = set()
    categories, winners = [], {}
    for order, cat in enumerate(cats):
        prev = prev_cats.get(normalize(cat.name)) or next(
            (prev_cats[normalize(a)] for a in CATEGORY_ALIASES.get(normalize(cat.name), []) if normalize(a) in prev_cats),
            None,
        )
        cid = _unique(prev["id"] if prev else slugify(cat.name), used_cat)
        # Nome -> fila de indicados anteriores (nomes repetidos são consumidos em ordem).
        prev_noms: dict[str, list[dict]] = {}
        for n in (prev or {}).get("nominees", []):
            prev_noms.setdefault(normalize(n["name"]), []).append(n)
        for n in (prev or {}).get("nominees", []):  # apelidos antigos também identificam
            for a in n.get("aliases", []):
                prev_noms.setdefault(normalize(a), []).append(n)
        used_nom: set[str] = set()
        consumed: set[int] = set()
        nominees = []
        for nom in cat.nominees:
            key = normalize(nom.name)
            queue = [n for n in prev_noms.get(key, []) if id(n) not in consumed]
            old = queue[0] if queue else None
            if old is not None:
                consumed.add(id(old))
            nid = _unique(old["id"] if old else prev_nominee_ids.get(key, slugify(nom.name)), used_nom)
            entry: dict = {"id": nid, "name": nom.name}
            if nom.subtitle:
                entry["subtitle"] = nom.subtitle
            aliases = list(dict.fromkeys((old or {}).get("aliases", []) + nominee_aliases(nom.name)))[:ALIASES_MAX]
            entry["aliases"] = aliases
            if old and old.get("image_url"):
                entry["image_url"] = old["image_url"]  # preserva imagens já curadas
            nominees.append(entry)
            if nom.winner:
                winners[cid] = nid
        cat_aliases = (prev or {}).get("aliases") or CATEGORY_ALIASES.get(normalize(cat.name), [])
        categories.append(
            {"id": cid, "name": cat.name, "aliases": cat_aliases[:ALIASES_MAX], "order": order, "nominees": nominees}
        )

    event = {
        "schema_version": 1,
        "id": preset.id,
        "event_version": 1,
        "name": preset.name,
        "edition": preset.edition,
        "description": preset.description,
        "locale": preset.locale,
        "official": True,
        "categories": categories,
    }
    if previous:
        same = {k: v for k, v in previous.items() if k != "event_version"} == {
            k: v for k, v in event.items() if k != "event_version"
        }
        event["event_version"] = previous.get("event_version", 1) + (0 if same else 1)
    # Vencedores só são confiáveis se houver um por categoria (cerimônia já aconteceu).
    if len(winners) != len(categories):
        winners = {}
    return event, winners


# ---------------------------------------------------------------------------
# Rede
# ---------------------------------------------------------------------------


def fetch_html(title: str, lang: str = "en", retries: int = 4) -> str:
    import requests  # import tardio: --html funciona sem requests

    url = WIKI_REST.format(lang=lang, title=title.replace(" ", "_"))
    delay = 5.0
    for attempt in range(retries):
        r = requests.get(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html"}, timeout=30)
        if r.status_code == 200:
            return r.text
        if r.status_code == 404:
            raise SystemExit(f"Página não encontrada na Wikipedia: {title}")
        if r.status_code in (429, 503) and attempt < retries - 1:
            wait = float(r.headers.get("Retry-After") or delay)
            print(f"Wikipedia pediu para esperar ({r.status_code}); tentando de novo em {wait:.0f}s…", file=sys.stderr)
            time.sleep(wait)
            delay *= 2
            continue
        raise SystemExit(f"Falha ao baixar {url}: HTTP {r.status_code}")
    raise SystemExit("Falha ao baixar a página")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def main(argv: Iterable[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Gera o JSON de evento a partir da Wikipedia.")
    sub = ap.add_subparsers(dest="kind", required=True)
    for kind, label in (("tga", "The Game Awards"), ("oscar", "Oscar (ano da cerimônia)")):
        p = sub.add_parser(kind, help=label)
        p.add_argument("year", type=int)
    pg = sub.add_parser("page", help="qualquer página da Wikipedia com tabela de indicados")
    pg.add_argument("title", help='ex.: "Golden_Globe_Awards_2026"')
    pg.add_argument("--id", required=True)
    pg.add_argument("--name", required=True)
    pg.add_argument("--edition", default=None)
    for p in sub.choices.values():
        p.add_argument("--html", type=Path, help="usar HTML salvo em vez de baixar")
        p.add_argument("--out", type=Path, help="arquivo de saída (padrão: catálogo do app)")
        p.add_argument("--lang", default="en")
        p.add_argument("--dry-run", action="store_true", help="só mostra o resumo, não grava")
    args = ap.parse_args(list(argv) if argv is not None else None)

    if args.kind == "page":
        preset = Preset(
            page=args.title,
            id=slugify(args.id),
            name=args.name,
            edition=args.edition or "",
            description=f"Indicados de {args.name}.",
        )
    else:
        preset = preset_for(args.kind, args.year)

    html = args.html.read_text(encoding="utf-8") if args.html else fetch_html(preset.page, args.lang)
    cats = parse_categories(html)
    if not cats:
        print("Nenhuma tabela de indicados encontrada nessa página.", file=sys.stderr)
        return 2

    out = args.out or CATALOG_DIR / f"{preset.id}.json"
    previous = json.loads(out.read_text(encoding="utf-8")) if out.exists() else None
    event, winners = build_event(preset, cats, previous)
    if not event["edition"]:
        event.pop("edition")

    total = sum(len(c["nominees"]) for c in event["categories"])
    print(f"{preset.name} {preset.edition}: {len(event['categories'])} categorias, {total} indicados", file=sys.stderr)
    for c in event["categories"]:
        w = winners.get(c["id"])
        wname = next((n["name"] for n in c["nominees"] if n["id"] == w), None) if w else None
        print(f"  - {c['name']} ({len(c['nominees'])})" + (f"  vencedor: {wname}" if wname else ""), file=sys.stderr)

    if args.dry_run:
        return 0
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(event, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Gravado em {out} (event_version {event['event_version']})", file=sys.stderr)
    print("Valide com: npm run catalog:validate", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
