import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4.9.0 IN-01 (STATE row 27, FAIL-AJ): the three UI faces are self-hosted through next/font/local.
// The woff2 files are the bytes the v4.8.0 build fetched from Google (desktop-dist/.next/static/media),
// so the sha256 below is the identity claim: a changed file is a changed rendering.
// Each subset's unicode-range is the one Google's stylesheet declared at that build.

const FONTS = path.join(process.cwd(), "app", "fonts");
const SRC = readFileSync(path.join(FONTS, "fonts.ts"), "utf8");

const RANGE = {
  "cyrillic-ext": "U+460-52F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F",
  cyrillic: "U+301,U+400-45F,U+490-491,U+4B0-4B1,U+2116",
  "greek-ext": "U+1F??",
  greek: "U+370-377,U+37A-37F,U+384-38A,U+38C,U+38E-3A1,U+3A3-3FF",
  vietnamese:
    "U+102-103,U+110-111,U+128-129,U+168-169,U+1A0-1A1,U+1AF-1B0,U+300-301,U+303-304,U+308-309,U+323,U+329,U+1EA0-1EF9,U+20AB",
  "latin-ext":
    "U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+304,U+308,U+329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF",
  latin:
    "U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
} as const;
type Subset = keyof typeof RANGE;

// file → [family, subset, weights as declared, sha256 of the v4.8.0 bytes]
const FACES: Record<string, [string, Subset, string[], string]> = {
  "inter-cyrillic-ext.woff2": ["Inter", "cyrillic-ext", ["100 900"], "fccca918fea40089dacadc7045861314d1a6bc91f1f323cc1eeb22ebcdb321b5"],
  "inter-cyrillic.woff2": ["Inter", "cyrillic", ["100 900"], "aebf2ab4a4ce6810d73c1ac7be7cafb4e5ec4cee2d6db5fb3e09691747ec4bd6"],
  "inter-greek-ext.woff2": ["Inter", "greek-ext", ["100 900"], "a2e2c783ca6f9c20486e81e72a279203e86730bbf8f01ff6a5ee9dbd09e1c271"],
  "inter-greek.woff2": ["Inter", "greek", ["100 900"], "46dd4cdca58c26ae87cc6927657bf83b2e8abfc39ffd0ab176e301a8d28d22bf"],
  "inter-vietnamese.woff2": ["Inter", "vietnamese", ["100 900"], "8db00ff46c67b22cda8bed865acf7077651cac8d2841d5b40980556b48961931"],
  "inter-latin-ext.woff2": ["Inter", "latin-ext", ["100 900"], "a28eb6d3ccb534ae0c94ca999371df024aab60b08c3c8a5720ee9e32fa0faaa2"],
  "inter-latin.woff2": ["Inter", "latin", ["100 900"], "c940764593d0fe5d596be327ca7558855e018039fb78509aa21921fd3644c3e4"],
  "jetbrains-mono-cyrillic-ext.woff2": ["JetBrains Mono", "cyrillic-ext", ["100 800"], "992eea2f70210457ddd1196de4df3240919ffe068ad188c79d985fba4565d3bf"],
  "jetbrains-mono-cyrillic.woff2": ["JetBrains Mono", "cyrillic", ["100 800"], "af7486955880be1c2b972e9c766acffb776768d669b6576ed9a0919ce72e7ca6"],
  "jetbrains-mono-greek.woff2": ["JetBrains Mono", "greek", ["100 800"], "3edf363dbf9d5fa0cdc784ae2b431a8a4152f4055a8a8858028c0bd668808273"],
  "jetbrains-mono-vietnamese.woff2": ["JetBrains Mono", "vietnamese", ["100 800"], "1390e86cc2823e759358918c01c4fcc1b6e4f01bca915bdbeb6d68eb5c244405"],
  "jetbrains-mono-latin-ext.woff2": ["JetBrains Mono", "latin-ext", ["100 800"], "7db7affbce1fdee69c1ffc2641bbca289b049867f524c9d861fe35ab6670bf29"],
  "jetbrains-mono-latin.woff2": ["JetBrains Mono", "latin", ["100 800"], "1e06740a02a443fb7f3eeda8fcaa685a0f6c620e3f01e6666e847295469ce3ad"],
  "space-grotesk-vietnamese.woff2": ["Space Grotesk", "vietnamese", ["600", "700"], "d699664b145bfeeccc66a4cce7fa55e14eb63efd7ec6b0b2ec52e25dd98f3917"],
  "space-grotesk-latin-ext.woff2": ["Space Grotesk", "latin-ext", ["600", "700"], "054c266fbb441ee059365dba0885d206f67ca05b375de869b88e02ebfccc9b9d"],
  "space-grotesk-latin.woff2": ["Space Grotesk", "latin", ["600", "700"], "a0d054c4af557de20afd6ca59f47ab353bcaec49c63ff04b6c9d39d0f8910557"],
};

/** Each `localFont({...})` call in fonts.ts, as the text between the call and its closing `});`. */
const CALLS = SRC.split(/localFont\(\{/).slice(1).map((c) => c.slice(0, c.indexOf("\n});")));

describe("self-hosted fonts (IN-01)", () => {
  it("app/fonts holds exactly the 16 v4.8.0 files, byte-identical", () => {
    const onDisk = readdirSync(FONTS).filter((f) => f.endsWith(".woff2")).sort();
    expect(onDisk).toEqual(Object.keys(FACES).sort());
    for (const [file, [, , , sha]] of Object.entries(FACES)) {
      const got = createHash("sha256").update(readFileSync(path.join(FONTS, file))).digest("hex");
      expect(got, file).toBe(sha);
    }
  });

  it("one call per file: its family, Google's unicode-range for that subset, and its weights", () => {
    expect(CALLS).toHaveLength(16);
    for (const [file, [family, subset, weights]] of Object.entries(FACES)) {
      const call = CALLS.find((c) => c.includes(`"./${file}"`));
      expect(call, file).toBeDefined();
      expect(call, file).toContain(`{ prop: "font-family", value: "${family}" }`);
      expect(call, file).toContain(`{ prop: "unicode-range", value: "${RANGE[subset]}" }`);
      const declared = [...call!.matchAll(/weight: "([^"]+)"/g)].map((m) => m[1]);
      expect(declared, file).toEqual(weights);
      expect(call, file).toContain('display: "swap"');
    }
  });

  it("only the latin face carries the CSS variable, the preload and the fallback face (as v4.8.0)", () => {
    const vars: Record<string, string> = {
      "inter-latin.woff2": "--font-inter",
      "jetbrains-mono-latin.woff2": "--font-jb",
      "space-grotesk-latin.woff2": "--font-space-grotesk",
    };
    for (const file of Object.keys(FACES)) {
      const call = CALLS.find((c) => c.includes(`"./${file}"`))!;
      if (vars[file]) {
        expect(call, file).toContain(`variable: "${vars[file]}"`);
        expect(call, file).not.toMatch(/preload|adjustFontFallback/);
      } else {
        expect(call, file).not.toContain("variable:");
        expect(call, file).toContain("preload: false");
        expect(call, file).toContain("adjustFontFallback: false");
      }
    }
  });

  it("subset calls follow Google's stylesheet order, so an overlapping range resolves to latin", () => {
    const order = Object.keys(RANGE);
    for (const family of ["inter", "jetbrains-mono", "space-grotesk"]) {
      const seen = CALLS.map((c) => /"\.\/([a-z-]+)\.woff2"/.exec(c)![1])
        .filter((f) => f.startsWith(family + "-"))
        .map((f) => order.indexOf(f.slice(family.length + 1)));
      expect(seen, family).toEqual([...seen].sort((a, b) => a - b));
    }
  });
});
