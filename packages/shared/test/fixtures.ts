import type { EventInput } from "../src/index.js";

export const sampleEventInput: EventInput = {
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
        { id: "clair-obscur-expedition-33", name: "Clair Obscur: Expedition 33", aliases: ["E33", "Expedition 33"] },
        { id: "hades-ii", name: "Hades II", aliases: ["Hades 2"] },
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
  ],
};
