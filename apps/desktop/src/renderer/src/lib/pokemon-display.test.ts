import { describe, expect, it } from "vitest";
import { formatGameName, formatPokemonDisplayName } from "./pokemon-display.ts";

describe("formatGameName", () => {
  it("normalizes ALL-CAPS ROM species and item names while preserving acronyms", () => {
    expect(formatGameName("SPOINK")).toBe("Spoink");
    expect(formatGameName("KOKNODON")).toBe("Koknodon");
    expect(formatGameName("SHNURGARST")).toBe("Shnurgarst");
    expect(formatGameName("PORYGON-Z")).toBe("Porygon-Z");
    expect(formatGameName("PORYGON2")).toBe("Porygon2");
    expect(formatGameName("HO-OH")).toBe("Ho-Oh");
    expect(formatGameName("MR. MIME")).toBe("Mr. Mime");
    expect(formatGameName("FARFETCH'D")).toBe("Farfetch'd");
    expect(formatGameName("NIDORAN♀")).toBe("Nidoran♀");
    expect(formatGameName("TM01: ERDBEBEN")).toBe("TM01: Erdbeben");
    expect(formatGameName("X-ANGRIFF")).toBe("X-Angriff");
    expect(formatGameName("ÄÖÜ")).toBe("Äöü");
  });

  it("leaves mixed-case names untouched", () => {
    expect(formatGameName("Erzelingen-Tor")).toBe("Erzelingen-Tor");
    expect(formatGameName("Route 204")).toBe("Route 204");
    expect(formatGameName("McFlurry")).toBe("McFlurry");
  });
});

describe("formatPokemonDisplayName", () => {
  it("normalizes un-nicknamed ALL-CAPS ROM species names", () => {
    expect(formatPokemonDisplayName("SPOINK", "SPOINK")).toBe("Spoink");
    expect(formatPokemonDisplayName("KOKNODON", "KOKNODON")).toBe("Koknodon");
    expect(formatPokemonDisplayName("SHNURGARST")).toBe("Shnurgarst");
  });

  it("preserves intentional custom ALL-CAPS nicknames when different from species", () => {
    expect(formatPokemonDisplayName("CHAD", "BIDOOF")).toBe("CHAD");
    expect(formatPokemonDisplayName("Bidoof", "BIDOOF")).toBe("Bidoof");
  });
});
