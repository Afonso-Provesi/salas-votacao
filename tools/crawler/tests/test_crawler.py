import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import crawler  # noqa: E402

FIX = Path(__file__).parent / "fixtures"


def load(name):
    return (FIX / name).read_text(encoding="utf-8")


def test_tga_categories_nominees_and_winners():
    cats = crawler.parse_categories(load("tga_sample.html"))
    names = [c.name for c in cats]
    assert names == ["Game of the Year", "Best Performance", "Best Score and Music", "Best Esports Team"]
    goty = cats[0]
    assert [n.name for n in goty.nominees] == [
        "Grand Theft Auto VI", "Hades II", "Hollow Knight: Silksong", "Pokémon Legends: Z-A",
    ]
    assert goty.nominees[0].winner and not goty.nominees[1].winner
    assert goty.nominees[0].subtitle == "Rockstar Games"
    assert goty.nominees[2].subtitle == "Team Cherry"  # referência [1] removida
    perf = cats[1].nominees[0]
    assert perf.name == "Jennifer English"
    assert perf.subtitle == "Maelle — Clair Obscur: Expedition 33"
    team = cats[3].nominees[0]
    assert (team.name, team.subtitle) == ("Team Falcons", "Counter-Strike 2")


def test_oscar_songs_countries_and_ties():
    cats = crawler.parse_categories(load("oscar_sample.html"))
    by = {c.name: c for c in cats}
    songs = by["Best Original Song"].nominees
    assert [s.name for s in songs] == ["El Mal", "Like a Bird", "The Journey"]
    assert songs[0].subtitle.startswith("Emilia Pérez — Music by")
    intl = by["Best International Feature Film"].nominees[0]
    assert (intl.name, intl.subtitle, intl.winner) == ("I'm Still Here", "Brazil", True)
    sv = by["Best International Feature Film 2"].nominees[0]
    assert (sv.name, sv.subtitle) == ("Sentimental Value", "Norway — in Norwegian, Swedish, and English")
    short = by["Best Live Action Short Film"].nominees
    assert [n.name for n in short] == ["The Singers", "Two People Exchanging Saliva", "Butcher's Stain", "A Friend of Dorothy"]
    assert [n.winner for n in short] == [True, True, False, False]  # empate


def test_build_event_ids_aliases_and_duplicates():
    preset = crawler.preset_for("tga", 2026)
    event, winners = crawler.build_event(preset, crawler.parse_categories(load("tga_sample.html")))
    goty = event["categories"][0]
    assert goty["id"] == "game-of-the-year" and "GOTY" in goty["aliases"]
    ids = [n["id"] for n in goty["nominees"]]
    assert ids[0] == "grand-theft-auto-vi" and len(set(ids)) == len(ids)
    gta = goty["nominees"][0]
    assert "GTA VI" in gta["aliases"]
    hades = goty["nominees"][1]
    assert "Hades 2" in hades["aliases"]
    silk = goty["nominees"][2]
    assert "Silksong" in silk["aliases"]
    score = event["categories"][2]
    assert [n["id"] for n in score["nominees"]] == ["death-stranding-2-on-the-beach", "hades-ii", "hades-ii-2"]
    assert winners["game-of-the-year"] == "grand-theft-auto-vi"


def test_stable_ids_and_version_bump():
    preset = crawler.preset_for("tga", 2026)
    cats = crawler.parse_categories(load("tga_sample.html"))
    first, _ = crawler.build_event(preset, cats)
    # Simula curadoria manual: id e imagem trocados à mão devem sobreviver.
    first["categories"][0]["nominees"][1]["id"] = "hades-2-custom"
    first["categories"][0]["nominees"][1]["image_url"] = "https://exemplo.com/hades.webp"
    again, _ = crawler.build_event(preset, cats, previous=first)
    nom = again["categories"][0]["nominees"][1]
    assert nom["id"] == "hades-2-custom" and nom["image_url"].startswith("https://")
    assert again["event_version"] == first["event_version"]  # nada mudou
    cats[0].nominees.pop()
    changed, _ = crawler.build_event(preset, cats, previous=again)
    assert changed["event_version"] == again["event_version"] + 1


def test_oscar_preset_ordinal():
    assert crawler.preset_for("oscar", 2026).page == "98th_Academy_Awards"
    assert crawler.preset_for("oscar", 2023).page == "95th_Academy_Awards"
    assert crawler.ordinal(101) == "101st" and crawler.ordinal(112) == "112th"


def test_cli_with_saved_html(tmp_path):
    out = tmp_path / "tga.json"
    rc = crawler.main(["tga", "2026", "--html", str(FIX / "tga_sample.html"), "--out", str(out)])
    assert rc == 0
    data = json.loads(out.read_text(encoding="utf-8"))
    assert data["id"] == "tga-2026" and data["official"] is True


def test_current_wikipedia_format_header_row_and_nested_winner():
    """Formato atual: nomes das categorias em <th>; vencedor no topo com os demais aninhados."""
    cats = crawler.parse_categories(load("tga_current_format.html"))
    assert [c.name for c in cats] == ["Game of the Year", "Best Game Direction", "Best Esports Athlete", "Best Adaptation"]
    goty = cats[0]
    assert [n.name for n in goty.nominees] == ["Grand Theft Auto VI", "007 First Light", "Control Resonant"]
    assert [n.winner for n in goty.nominees] == [True, False, False]
    athlete = cats[2].nominees[0]
    assert (athlete.name, athlete.subtitle) == ("Chovy", "Jung Ji-hoon — Gen.G")
    film = cats[3].nominees[0]
    assert (film.name, film.subtitle) == ("Resident Evil", "feature film — Capcom")


def test_pre_ceremony_flat_list_has_no_winners():
    cats = crawler.parse_categories(load("tga_current_format.html"))
    direction = cats[1]
    assert len(direction.nominees) == 3 and not any(n.winner for n in direction.nominees)
    event, winners = crawler.build_event(crawler.preset_for("tga", 2026), cats)
    assert winners == {}  # nem todas as categorias têm vencedor -> não confia
