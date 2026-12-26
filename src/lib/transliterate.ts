/**
 * Lightweight, zero-dependency, 0ms phonetic transliterator for Indic scripts
 * (Devanagari/Hindi, Malayalam, Tamil) -> readable Romanized Latin letters (ABC mode).
 * Used purely for live transcript display so toggling ABC <-> Native never triggers extra LLM calls.
 */

const DEVANAGARI_VOWELS: Record<string, string> = {
  अ: "a", आ: "aa", इ: "i", ई: "ee", उ: "u", ऊ: "oo", ऋ: "ri",
  ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऑ: "o",
};
const DEVANAGARI_MATRAS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e",
};
const DEVANAGARI_CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "ng",
  च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "ny",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "ph", ब: "b", भ: "bh", म: "m",
  य: "y", र: "r", ल: "l", व: "v", श: "sh", ष: "sh", स: "s", ह: "h",
  क़: "q", ख़: "kh", ग़: "g", ज़: "z", ड़: "r", ढ़: "rh", फ़: "f", ळ: "l",
};
const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
};

const MALAYALAM_VOWELS: Record<string, string> = {
  അ: "a", ആ: "aa", ഇ: "i", ഈ: "ee", ഉ: "u", ഊ: "oo", ഋ: "ri",
  എ: "e", ഏ: "e", ഐ: "ai", ഒ: "o", ഓ: "o", ഔ: "au",
};
const MALAYALAM_MATRAS: Record<string, string> = {
  "ാ": "a", "ി": "i", "ീ": "ee", "ു": "u", "ൂ": "oo", "ൃ": "ri",
  "െ": "e", "േ": "e", "ൈ": "ai", "ൊ": "o", "ോ": "o", "ൗ": "au", "ൌ": "au",
};
const MALAYALAM_CONSONANTS: Record<string, string> = {
  ക: "k", ഖ: "kh", ഗ: "g", ഘ: "gh", ങ: "ng",
  ച: "ch", ഛ: "chh", ജ: "j", ഝ: "jh", ഞ: "nj",
  ട: "t", ഠ: "th", ഡ: "d", ഢ: "dh", ണ: "n",
  ത: "th", ഥ: "th", ദ: "d", ധ: "dh", ന: "n",
  പ: "p", ഫ: "f", ബ: "b", ഭ: "bh", മ: "m",
  യ: "y", ര: "r", റ: "r", ല: "l", ള: "l", ഴ: "zh", വ: "v",
  ശ: "sh", ഷ: "sh", സ: "s", ഹ: "h",
  ൺ: "n", ൻ: "n", ർ: "r", ൽ: "l", ൾ: "l", ൿ: "k",
};

const TAMIL_VOWELS: Record<string, string> = {
  அ: "a", ஆ: "aa", இ: "i", ஈ: "ee", உ: "u", ஊ: "oo",
  எ: "e", ஏ: "e", ஐ: "ai", ஒ: "o", ஓ: "o", ஔ: "au",
};
const TAMIL_MATRAS: Record<string, string> = {
  "ா": "a", "ி": "i", "ீ": "ee", "ு": "u", "ூ": "oo",
  "ெ": "e", "ே": "e", "ை": "ai", "ொ": "o", "ோ": "o", "ௌ": "au",
};
const TAMIL_CONSONANTS: Record<string, string> = {
  க: "k", ங: "ng", ச: "ch", ஜ: "j", ஞ: "ny",
  ட: "t", ண: "n", த: "th", ந: "n", ன: "n",
  ப: "p", ம: "m", ய: "y", ர: "r", ற: "r",
  ல: "l", ள: "l", ழ: "zh", வ: "v",
  ஶ: "sh", ஷ: "sh", ஸ: "s", ஹ: "h",
};

function transliterateScript(
  input: string,
  vowels: Record<string, string>,
  matras: Record<string, string>,
  consonants: Record<string, string>,
  virama: string,
  extra: Record<string, string>,
  dropWordFinalSchwa: boolean
): string {
  const chars = Array.from(input);
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (extra[ch] !== undefined) {
      out += extra[ch];
      continue;
    }
    if (vowels[ch] !== undefined) {
      out += vowels[ch];
      continue;
    }
    if (consonants[ch] !== undefined) {
      let base = consonants[ch];
      const next = chars[i + 1];
      // Handle Devanagari nukta (़) on क/ख/ग/ज/ड/ढ/फ
      if (next === "़") {
        const nuktaMap: Record<string, string> = {
          k: "q", kh: "kh", g: "gh", j: "z", d: "r", dh: "rh", ph: "f",
        };
        base = nuktaMap[base] ?? base;
        i++;
      }
      const after = chars[i + 1];
      if (after === virama) {
        out += base;
        i++;
      } else if (after && matras[after] !== undefined) {
        out += base + matras[after];
        i++;
      } else {
        // Keep inherent 'a' unless word-final in Hindi (schwa deletion)
        const isWordEnd =
          !after || /[\s.,?!;:\-"')\]।]/.test(after);
        out += dropWordFinalSchwa && isWordEnd ? base : `${base}a`;
      }
      continue;
    }
    if (ch === virama) continue;
    if (matras[ch] !== undefined) {
      out += matras[ch];
      continue;
    }
    out += ch;
  }
  return out;
}

export function romanizeIndicText(text: string): string {
  if (!/[\u0900-\u0D7F]/.test(text)) return text;

  let result = text;

  if (/[\u0900-\u097F]/.test(result)) {
    result = transliterateScript(
      result,
      DEVANAGARI_VOWELS,
      DEVANAGARI_MATRAS,
      DEVANAGARI_CONSONANTS,
      "्",
      {
        ...DEVANAGARI_DIGITS,
        "ं": "n",
        "ँ": "n",
        "ः": "h",
        "।": ".",
        "॥": ".",
      },
      true
    );
  }

  if (/[\u0D00-\u0D7F]/.test(result)) {
    result = transliterateScript(
      result,
      MALAYALAM_VOWELS,
      MALAYALAM_MATRAS,
      MALAYALAM_CONSONANTS,
      "്",
      { "ം": "m", "ഃ": "h" },
      false
    );
  }

  if (/[\u0B80-\u0BFF]/.test(result)) {
    result = transliterateScript(
      result,
      TAMIL_VOWELS,
      TAMIL_MATRAS,
      TAMIL_CONSONANTS,
      "்",
      { "ஃ": "h" },
      false
    );
  }

  return result.replace(/(^\s*|[.?!]\s+)([a-z])/g, (_, pre: string, ch: string) => `${pre}${ch.toUpperCase()}`);
}
