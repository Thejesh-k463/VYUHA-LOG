import localFont from "next/font/local";

// Self-hosted typography (v4.9.0 IN-01, STATE row 27 / FAIL-AJ). `next/font/google` fetched these
// faces from Google at every `next build`, which failed CI and the Windows release leg. The woff2
// files beside this module are the SAME bytes the v4.8.0 build fetched (desktop-dist/.next/static/media),
// one file per Google subset, so every face renders as before and the build touches no network.
// tests/fonts-local.test.ts pins each file's sha256 and each call's unicode-range.
//
// One localFont() call per subset: next/font/local applies `declarations` to every file of a call,
// so a per-file `unicode-range` needs its own call. Each call names the real family (`font-family`
// declaration) so the browser composes the subsets into one family exactly as Google's stylesheet
// did; only the latin call carries the CSS variable, the preload and the metric-adjusted fallback
// face — v4.8.0 preloaded latin only. Calls follow Google's stylesheet order: where ranges overlap
// (U+304, U+308, U+329) the LAST face wins, i.e. latin. next/font requires literal arguments, so
// the ranges are written out per call (generated, not hand-typed).
//
// Inter carries the UI; JetBrains Mono carries every number (.tabular-nums/tables in globals.css);
// Space Grotesk carries titles and the wordmark (--font-display), 600/700 only — one variable file
// served under both weights, as Google served it.

const interCyrillicExt = localFont({
  src: [
    { path: "./inter-cyrillic-ext.woff2", weight: "100 900", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Inter" },
    { prop: "unicode-range", value: "U+460-52F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F" },
  ],
});
const interCyrillic = localFont({
  src: [
    { path: "./inter-cyrillic.woff2", weight: "100 900", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Inter" },
    { prop: "unicode-range", value: "U+301,U+400-45F,U+490-491,U+4B0-4B1,U+2116" },
  ],
});
const interGreekExt = localFont({
  src: [
    { path: "./inter-greek-ext.woff2", weight: "100 900", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Inter" },
    { prop: "unicode-range", value: "U+1F??" },
  ],
});
const interGreek = localFont({
  src: [
    { path: "./inter-greek.woff2", weight: "100 900", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Inter" },
    { prop: "unicode-range", value: "U+370-377,U+37A-37F,U+384-38A,U+38C,U+38E-3A1,U+3A3-3FF" },
  ],
});
const interVietnamese = localFont({
  src: [
    { path: "./inter-vietnamese.woff2", weight: "100 900", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Inter" },
    { prop: "unicode-range", value: "U+102-103,U+110-111,U+128-129,U+168-169,U+1A0-1A1,U+1AF-1B0,U+300-301,U+303-304,U+308-309,U+323,U+329,U+1EA0-1EF9,U+20AB" },
  ],
});
const interLatinExt = localFont({
  src: [
    { path: "./inter-latin-ext.woff2", weight: "100 900", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Inter" },
    { prop: "unicode-range", value: "U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+304,U+308,U+329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF" },
  ],
});
export const inter = localFont({
  src: [
    { path: "./inter-latin.woff2", weight: "100 900", style: "normal" },
  ],
  display: "swap",
  variable: "--font-inter",
  declarations: [
    { prop: "font-family", value: "Inter" },
    { prop: "unicode-range", value: "U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  ],
});

const jbMonoCyrillicExt = localFont({
  src: [
    { path: "./jetbrains-mono-cyrillic-ext.woff2", weight: "100 800", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "JetBrains Mono" },
    { prop: "unicode-range", value: "U+460-52F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F" },
  ],
});
const jbMonoCyrillic = localFont({
  src: [
    { path: "./jetbrains-mono-cyrillic.woff2", weight: "100 800", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "JetBrains Mono" },
    { prop: "unicode-range", value: "U+301,U+400-45F,U+490-491,U+4B0-4B1,U+2116" },
  ],
});
const jbMonoGreek = localFont({
  src: [
    { path: "./jetbrains-mono-greek.woff2", weight: "100 800", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "JetBrains Mono" },
    { prop: "unicode-range", value: "U+370-377,U+37A-37F,U+384-38A,U+38C,U+38E-3A1,U+3A3-3FF" },
  ],
});
const jbMonoVietnamese = localFont({
  src: [
    { path: "./jetbrains-mono-vietnamese.woff2", weight: "100 800", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "JetBrains Mono" },
    { prop: "unicode-range", value: "U+102-103,U+110-111,U+128-129,U+168-169,U+1A0-1A1,U+1AF-1B0,U+300-301,U+303-304,U+308-309,U+323,U+329,U+1EA0-1EF9,U+20AB" },
  ],
});
const jbMonoLatinExt = localFont({
  src: [
    { path: "./jetbrains-mono-latin-ext.woff2", weight: "100 800", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "JetBrains Mono" },
    { prop: "unicode-range", value: "U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+304,U+308,U+329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF" },
  ],
});
export const jbMono = localFont({
  src: [
    { path: "./jetbrains-mono-latin.woff2", weight: "100 800", style: "normal" },
  ],
  display: "swap",
  variable: "--font-jb",
  declarations: [
    { prop: "font-family", value: "JetBrains Mono" },
    { prop: "unicode-range", value: "U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  ],
});

const spaceGroteskVietnamese = localFont({
  src: [
    { path: "./space-grotesk-vietnamese.woff2", weight: "600", style: "normal" },
    { path: "./space-grotesk-vietnamese.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Space Grotesk" },
    { prop: "unicode-range", value: "U+102-103,U+110-111,U+128-129,U+168-169,U+1A0-1A1,U+1AF-1B0,U+300-301,U+303-304,U+308-309,U+323,U+329,U+1EA0-1EF9,U+20AB" },
  ],
});
const spaceGroteskLatinExt = localFont({
  src: [
    { path: "./space-grotesk-latin-ext.woff2", weight: "600", style: "normal" },
    { path: "./space-grotesk-latin-ext.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "font-family", value: "Space Grotesk" },
    { prop: "unicode-range", value: "U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+304,U+308,U+329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF" },
  ],
});
export const spaceGrotesk = localFont({
  src: [
    { path: "./space-grotesk-latin.woff2", weight: "600", style: "normal" },
    { path: "./space-grotesk-latin.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  variable: "--font-space-grotesk",
  declarations: [
    { prop: "font-family", value: "Space Grotesk" },
    { prop: "unicode-range", value: "U+??,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  ],
});

/**
 * The non-latin subset faces. Nothing reads their class names — their @font-face rules are the
 * point (the browser composes them into the family by unicode-range). Exported so the bindings
 * are not "unused"; the import of this module is what carries their CSS.
 */
export const subsetFaces = [
  interCyrillicExt,
  interCyrillic,
  interGreekExt,
  interGreek,
  interVietnamese,
  interLatinExt,
  jbMonoCyrillicExt,
  jbMonoCyrillic,
  jbMonoGreek,
  jbMonoVietnamese,
  jbMonoLatinExt,
  spaceGroteskVietnamese,
  spaceGroteskLatinExt,
];
