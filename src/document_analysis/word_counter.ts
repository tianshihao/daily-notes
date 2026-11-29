const ideograph = /\p{Unified_Ideograph}/u;
const highSurrogate = /[\uD800-\uDBFF]/;
const letter = /\p{L}/u;
const htmlTag = /<\/?[a-z][\w:-]*(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
const outsideBmpHan = /[^\u3400-\u4DBF\u4E00-\u9FFF]/;
const asciiLetters = /^[A-Za-z]+$/;
const simpleWord = /^[A-Za-z]+[.,;:!?]?$/;
const longRunLength = 8192;
const segmentsPerSlice = 256;
const dictionaryScripts = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export type WordScan<Result = number> = Generator<string | undefined, Result, number | undefined>;

export function removeHtmlTags(text: string, replacement = ""): string {
  return text.replace(htmlTag, replacement);
}

const enum WordCharacter {
  Unsupported,
  Boundary,
  Letter,
  Number,
  Connector,
  LetterJoiner,
  NumberJoiner,
  LetterOrNumberJoiner,
  RuntimeJoiner,
  Han,
  SupplementaryHanStart,
}

interface KnownCount {
  count: number;
  hasLetter: boolean;
  previous: WordCharacter;
}

let characterKinds: Uint8Array | undefined;

function createCharacterKinds(): Uint8Array {
  // ASCII and common Chinese text can be counted without constructing word segments.
  const kinds = new Uint8Array(0x10000);
  kinds.fill(WordCharacter.Boundary, 0, 0x80);
  kinds.fill(WordCharacter.Letter, 0x41, 0x5b);
  kinds.fill(WordCharacter.Letter, 0x61, 0x7b);
  kinds.fill(WordCharacter.Number, 0x30, 0x3a);
  kinds.fill(WordCharacter.Han, 0x3400, 0x4dc0);
  kinds.fill(WordCharacter.Han, 0x4e00, 0xa000);
  kinds.fill(WordCharacter.SupplementaryHanStart, 0xd840, 0xdc00);
  kinds.fill(WordCharacter.Boundary, 0x2000, 0x200b);
  // These compatibility ideographs also have the Unified_Ideograph property.
  for (const code of [0xfa0e, 0xfa0f, 0xfa11, 0xfa13, 0xfa14, 0xfa1f, 0xfa21, 0xfa23, 0xfa24, 0xfa27, 0xfa28, 0xfa29]) {
    kinds[code] = WordCharacter.Han;
  }
  for (const ch of "\u00A0\u1680\u2028\u2029\u202F\u205F\u3000\uFEFF、。！？【】「」（）《》『』〖〗“”–—…") {
    kinds[ch.charCodeAt(0)] = WordCharacter.Boundary;
  }
  for (const ch of "_＿") {
    kinds[ch.charCodeAt(0)] = WordCharacter.Connector;
  }
  kinds["·".charCodeAt(0)] = WordCharacter.LetterJoiner;
  for (const ch of ",;，；") {
    kinds[ch.charCodeAt(0)] = WordCharacter.NumberJoiner;
  }
  for (const ch of "'‘’＇") {
    kinds[ch.charCodeAt(0)] = WordCharacter.LetterOrNumberJoiner;
  }
  for (const ch of ".．:：") {
    kinds[ch.charCodeAt(0)] = WordCharacter.RuntimeJoiner;
  }
  return kinds;
}

export class WordCounter {
  private words?: Intl.Segmenter;

  count(text: string): number {
    if (!text.length) {
      return 0;
    }
    if (text.length >= 256 && text.charCodeAt(0) >= 0x3400 && text.charCodeAt(0) <= 0x9fff &&
      !outsideBmpHan.test(text)) {
      return text.length;
    }
    const known = this.countKnown(text);
    if (known !== undefined) {
      return known;
    }
    const scan = this.countWithSegmenter(text);
    let step = scan.next();
    while (!step.done) {
      step = scan.next();
    }
    return step.value;
  }

  *countInSlices(text: string): WordScan {
    if (text.length <= longRunLength) {
      return this.count(text);
    }
    const state: KnownCount = { count: 0, hasLetter: false, previous: WordCharacter.Boundary };
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + longRunLength, text.length);
      const last = text.charCodeAt(end - 1);
      if (end < text.length && last >= 0xd800 && last <= 0xdbff) {
        end++;
      }
      if (asciiLetters.test(text.slice(start, end))) {
        if (!state.hasLetter) {
          state.count++;
        }
        state.hasLetter = true;
        state.previous = WordCharacter.Letter;
      } else if (this.countKnown(text, start, end, state) === undefined) {
        return yield* this.countWithSegmenter(text);
      }
      start = end;
      yield;
    }
    return state.count;
  }

  private countKnown(text: string, start = 0, end = text.length, state?: KnownCount): number | undefined {
    const kinds = characterKinds ??= createCharacterKinds();
    let count = state?.count ?? 0;
    let hasLetter = state?.hasLetter ?? false;
    let previous = state?.previous ?? WordCharacter.Boundary;
    for (let index = start; index < end; index++) {
      const kind = kinds[text.charCodeAt(index)];
      if (kind === WordCharacter.Letter) {
        if (!hasLetter) {
          count++;
          hasLetter = true;
        }
      } else if (kind === WordCharacter.Boundary) {
        hasLetter = false;
      } else if (kind === WordCharacter.Han) {
        count++;
        hasLetter = false;
      } else if (kind === WordCharacter.Number || kind === WordCharacter.Connector) {
        // Digits and underscores continue a word, which still needs a letter to count.
      } else if (kind >= WordCharacter.LetterJoiner && kind <= WordCharacter.RuntimeJoiner) {
        const next = index + 1 < text.length ? kinds[text.charCodeAt(index + 1)] : WordCharacter.Boundary;
        const joinsLetters = next === WordCharacter.Letter && kind !== WordCharacter.NumberJoiner;
        const joinsNumbers = next === WordCharacter.Number && kind !== WordCharacter.LetterJoiner;
        if (previous !== next || (!joinsLetters && !joinsNumbers)) {
          hasLetter = false;
        } else if (kind === WordCharacter.RuntimeJoiner) {
          // ICU versions disagree on cases like "a.b" and "a:b".
          return;
        }
      } else if (kind === WordCharacter.SupplementaryHanStart && ideograph.test(text.slice(index, index + 2))) {
        count++;
        hasLetter = false;
        index++;
      } else {
        return;
      }
      previous = kind;
    }
    if (state) {
      state.count = count;
      state.hasLetter = hasLetter;
      state.previous = previous;
    }
    return count;
  }

  private *countWithSegmenter(text: string): WordScan {
    let count = 0;
    let nextYield = longRunLength;
    // Count Han by written character and let ICU find word boundaries in other runs.
    for (const matched of text.matchAll(/\p{Unified_Ideograph}+|[^\s\p{Unified_Ideograph}]+/gu)) {
      const [run] = matched;
      const index = matched.index ?? 0;
      if (index >= nextYield) {
        nextYield = index + longRunLength;
        yield;
      }
      if (ideograph.test(run)) {
        if (highSurrogate.test(run)) {
          let slice = 0;
          for (const _character of run) {
            count++;
            if (++slice === longRunLength) {
              slice = 0;
              yield;
            }
          }
        } else {
          count += run.length;
        }
      } else if (simpleWord.test(run)) {
        count++;
      } else if (letter.test(run)) {
        // ICU can spend one long, indivisible call initializing a dictionary.
        if (run.length >= 256_000 && dictionaryScripts.test(run)) {
          const result = yield run;
          if (result !== undefined) {
            count += result;
            continue;
          }
        }
        const words = this.words ??= new Intl.Segmenter("en", { granularity: "word" });
        const segments = words.segment(run);
        if (run.length < longRunLength) {
          for (const { segment, isWordLike } of segments) {
            if (isWordLike && letter.test(segment)) {
              count++;
            }
          }
          continue;
        }

        // Indexed traversal avoids repeatedly copying the full run in older V8 releases.
        let segmentCount = 0;
        for (let offset = 0; offset < run.length;) {
          const { segment, isWordLike, index } = segments.containing(offset)!;
          offset = index + segment.length;
          if (isWordLike && letter.test(segment)) {
            count++;
          }
          if (++segmentCount === segmentsPerSlice) {
            segmentCount = 0;
            yield;
          }
        }
      }
    }
    return count;
  }
}
