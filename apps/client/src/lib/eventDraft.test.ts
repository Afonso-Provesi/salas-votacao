import { describe, expect, it } from "vitest";
import { draftFromEvent, draftToInput, emptyDraft, newCategory, validateDraft } from "./eventDraft";
import { parseEvent } from "@salas/shared";

describe("rascunho de evento", () => {
  it("gera ids únicos a partir dos nomes", () => {
    const d = emptyDraft();
    d.name = "Meu Prêmio";
    const c1 = newCategory("Melhor Jogo");
    c1.nominees[0]!.name = "Hades II";
    c1.nominees[1]!.name = "Hades II";
    const c2 = newCategory("Melhor Jogo");
    c2.nominees[0]!.name = "A";
    c2.nominees[1]!.name = "B";
    d.categories = [c1, c2];
    const input = draftToInput(d);
    expect(input.id).toBe("meu-premio");
    expect(input.categories.map((c) => c.id)).toEqual(["melhor-jogo", "melhor-jogo-2"]);
    expect(input.categories[0]!.nominees.map((n) => n.id)).toEqual(["hades-ii", "hades-ii-2"]);
    expect(validateDraft(d).ok).toBe(true);
  });

  it("clonar preserva ids e incrementa event_version ao editar", () => {
    const ev = parseEvent({
      schema_version: 1, id: "tga", event_version: 3, name: "TGA", official: true,
      categories: [{ id: "goty", name: "GOTY", order: 0, nominees: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }],
    });
    if (!ev.ok) throw new Error();
    const d = draftFromEvent(ev.value);
    expect(draftToInput(d).event_version).toBe(3);
    d.dirty = true;
    d.categories[0]!.name = "Jogo do Ano";
    const input = draftToInput(d);
    expect(input.event_version).toBe(4);
    expect(input.id).toBe("tga");
    expect(input.official).toBe(false);
    expect(input.categories[0]!.id).toBe("goty");
  });
});
