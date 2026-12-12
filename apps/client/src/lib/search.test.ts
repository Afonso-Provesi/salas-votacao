import { describe, expect, it } from "vitest";
import { parseEvent } from "@salas/shared";
import { buildSearchIndex, searchCategories } from "./search";

const parsed = parseEvent({
  schema_version: 1,
  id: "mini-awards",
  event_version: 1,
  name: "Mini Awards",
  categories: [
    {
      id: "game-of-the-year",
      name: "Game of the Year",
      aliases: ["GOTY", "Jogo do Ano"],
      order: 0,
      nominees: [
        { id: "clair-obscur-expedition-33", name: "Clair Obscur: Expedition 33", aliases: ["E33"] },
        { id: "hollow-knight-silksong", name: "Hollow Knight: Silksong", aliases: ["Silksong"] },
      ],
    },
    {
      id: "best-score-and-music",
      name: "Best Score and Music",
      aliases: ["Trilha Sonora"],
      order: 1,
      nominees: [
        { id: "hades-ii", name: "Hades II", aliases: [] },
        { id: "death-stranding-2", name: "Death Stranding 2: On the Beach", aliases: ["DS2"] },
      ],
    },
    {
      id: "best-action-adventure",
      name: "Best Action/Adventure",
      aliases: ["Ação e Aventura"],
      order: 2,
      nominees: [
        { id: "hollow-knight-silksong", name: "Hollow Knight: Silksong", aliases: [] },
        { id: "ghost-of-yotei", name: "Ghost of Yōtei", aliases: [] },
      ],
    },
  ],
});
if (!parsed.ok) throw new Error(parsed.errors.join());
const index = buildSearchIndex(parsed.value);

describe("busca do host", () => {
  it("goty -> Game of the Year", () => {
    expect(searchCategories(index, "goty")[0]?.category.id).toBe("game-of-the-year");
  });
  it("trilha -> Best Score and Music (alias PT)", () => {
    expect(searchCategories(index, "trilha")[0]?.category.id).toBe("best-score-and-music");
  });
  it("silksong -> categorias onde o jogo concorre", () => {
    const hits = searchCategories(index, "silksong");
    expect(hits.map((h) => h.category.id).sort()).toEqual(["best-action-adventure", "game-of-the-year"]);
    expect(hits[0]?.nominees).toContain("Hollow Knight: Silksong");
  });
  it("ignora acentos e pontuação", () => {
    expect(searchCategories(index, "acao aventura")[0]?.category.id).toBe("best-action-adventure");
    expect(searchCategories(index, "yotei")[0]?.category.id).toBe("best-action-adventure");
  });
});
