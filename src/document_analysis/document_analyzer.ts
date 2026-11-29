import { Range, type TextDocument, type TextDocumentChangeEvent, type TextDocumentContentChangeEvent } from "vscode";
import { BackgroundWordCounter } from "./background_word_counter";
import { removeHtmlTags, WordCounter, type WordScan } from "./word_counter";

interface DocumentStats {
  readonly wordCount: number;
  readonly language: string;
}

interface LanguageAnalysis {
  readonly version: number;
  readonly sample: string;
  readonly value: string;
}

interface LongLine {
  readonly text: string;
  readonly wordCount: number;
}

type LineCount = number | LongLine;

interface LineEdit {
  readonly version: number;
  readonly first: number;
  readonly removed: number;
  readonly inserted: number;
}

interface Analysis {
  version: number;
  wordCount: number;
  // Present when each line can be counted independently.
  lines?: LineCount[];
  pendingEdit?: LineEdit;
  language?: LanguageAnalysis;
  stats?: DocumentStats;
}

const windowSize = 512;
const workBlockSize = 8192;
const backgroundThreshold = 48_000;
const dailyHeading = /^#[ \t]+\d{4}-\d{1,2}-\d{1,2}[ \t]+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[ \t]*\r?$/m;

/** Sample the beginning, middle and end without copying the entire note. */
function getLanguageSample(document: TextDocument): string {
  const length = document.offsetAt(document.positionAt(Number.MAX_SAFE_INTEGER));
  if (length <= windowSize * 3) {
    return document.getText();
  }
  const lastStart = length - windowSize;
  return [0, Math.floor(lastStart / 2), lastStart].map(start => {
    const range = new Range(document.positionAt(start), document.positionAt(start + windowSize));
    const excerpt = document.getText(range);
    // A window may start or end halfway through an HTML tag.
    return excerpt.replace(/^[^<>]*>/, "").replace(/<[^<>]*$/, "");
  }).join(".\n");
}

function detectLanguage(sample: string): string {
  const prose = removeHtmlTags(sample.replace(dailyHeading, ""), " ");
  let letters = 0;
  for (const _letter of prose.matchAll(/\p{L}/gu)) {
    if (++letters === 10) {
      break;
    }
  }
  if (letters < 4) {
    return "und";
  }

  // Load the profiles on first use, when a visible note has text to classify.
  const { detectAll } = require("tinyld/light") as typeof import("tinyld/light");
  const [first, second] = detectAll(prose);
  // TinyLD scores rank candidates. Treat a short or close contest as inconclusive.
  if (!first || (second && (letters < 10 || first.accuracy < 1.3 * second.accuracy))) {
    return "und";
  }
  return first.lang;
}

const unfinishedTag = /<\/?[A-Za-z][\w:-]*(?=[\s/>]|$)/;
const longLineLength = 8192;
const editContextLength = 256;
const lineWords = (line: LineCount) => typeof line === "number" ? line : line.wordCount;

export class DocumentAnalyzer {
  private readonly counter = new WordCounter();
  private readonly documents = new WeakMap<TextDocument, Analysis>();

  analyze(document: TextDocument, refreshLanguage = true): DocumentStats {
    let analysis = this.documents.get(document);
    if (!analysis || analysis.version !== document.version) {
      const scan = this.scan(document);
      let step = scan.next();
      while (!step.done) {
        step = scan.next();
      }
      analysis = step.value;
      this.cache(document, analysis);
    }
    if (refreshLanguage && analysis.language?.version !== document.version) {
      const sample = getLanguageSample(document);
      const value = sample === analysis.language?.sample ? analysis.language.value : detectLanguage(sample);
      analysis.language = { version: document.version, sample, value };
    }
    const language = analysis.language?.value ?? "…";
    if (analysis.stats?.wordCount !== analysis.wordCount || analysis.stats.language !== language) {
      analysis.stats = { wordCount: analysis.wordCount, language };
    }
    return analysis.stats;
  }

  private cache(document: TextDocument, analysis: Analysis): void {
    analysis.language = this.documents.get(document)?.language;
    this.documents.set(document, analysis);
  }

  /** Fill a cold cache in short slices so closing or hiding a large note can interrupt it. */
  prepare(document: TextDocument, signal: AbortSignal): Promise<void> | undefined {
    if (this.documents.get(document)?.version === document.version ||
      (document.lineCount < backgroundThreshold &&
        document.offsetAt(document.positionAt(Number.MAX_SAFE_INTEGER)) < backgroundThreshold)) {
      return;
    }
    return this.scanInBackground(document, signal);
  }

  private async scanInBackground(document: TextDocument, signal: AbortSignal): Promise<void> {
    const version = document.version;
    const scan = this.scan(document);
    let worker: BackgroundWordCounter | undefined;
    let workerUnavailable = false;
    let result: number | undefined;
    try {
      while (!signal.aborted && document.version === version) {
        await new Promise<void>(resolve => setImmediate(resolve));
        if (signal.aborted || document.version !== version) {
          return;
        }
        const deadline = performance.now() + 5;
        do {
          const step = scan.next(result);
          result = undefined;
          if (step.done) {
            this.cache(document, step.value);
            return;
          }
          if (step.value && !workerUnavailable) {
            try {
              worker ??= new BackgroundWordCounter();
              result = await worker.count(step.value, signal);
            } catch {
              workerUnavailable = true;
              worker?.dispose();
              worker = undefined;
            }
            if (signal.aborted || document.version !== version) {
              return;
            }
          }
        } while (performance.now() < deadline);
      }
    } finally {
      worker?.dispose();
    }
  }

  recordChanges({ document, contentChanges }: TextDocumentChangeEvent): void {
    const analysis = this.documents.get(document);
    const lines = analysis?.lines;
    const pending = analysis?.pendingEdit;
    if (!analysis || !lines || (pending?.version ?? analysis.version) !== document.version - 1 || !contentChanges.length) {
      return;
    }

    // VS Code supplies ranges in the old document. Lines outside this span retain their counts.
    let first = Number.POSITIVE_INFINITY;
    let end = 0;
    for (const { range } of contentChanges) {
      first = Math.min(first, range.start.line);
      end = Math.max(end, range.end.line + 1);
    }
    if (pending) {
      // Map the union back to the last version whose lines have been counted.
      first = Math.min(first, pending.first);
      end = Math.max(end, pending.first + pending.inserted) + pending.removed - pending.inserted;
    }
    const removed = end - first;
    const inserted = removed + document.lineCount - lines.length;
    const edit = { version: document.version, first, removed, inserted };
    if (pending || Math.max(removed, inserted) > 256) {
      analysis.pendingEdit = edit;
      return;
    }

    if (removed === 1 && inserted === 1) {
      const line = document.lineAt(first).text;
      const old = lines[first];
      const count = typeof old !== "number" && contentChanges.length === 1
        ? this.editLongLine(old, line, contentChanges[0])
        : this.countShortLine(line);
      if (count === undefined) {
        analysis.pendingEdit = edit;
        return;
      }
      lines[first] = count;
      analysis.wordCount += lineWords(count) - lineWords(old);
      analysis.version = document.version;
      return;
    }

    const counts: LineCount[] = [];
    let difference = 0;
    let length = 0;
    for (let i = 0; i < inserted; i++) {
      const line = document.lineAt(first + i).text;
      length += line.length;
      const count = length < workBlockSize ? this.countShortLine(line) : undefined;
      if (count === undefined) {
        analysis.pendingEdit = edit;
        return;
      }
      counts.push(count);
      difference += lineWords(count);
    }
    for (let i = first; i < end; i++) {
      difference -= lineWords(lines[i]);
    }
    lines.splice(first, removed, ...counts);
    analysis.wordCount += difference;
    analysis.version = document.version;
  }

  private countShortLine(line: string): number | undefined {
    if (line.length >= workBlockSize) {
      return;
    }
    const plain = this.visibleLine(line);
    return plain === undefined ? undefined : this.counter.count(plain);
  }

  private editLongLine(previous: LongLine, current: string, change: TextDocumentContentChangeEvent): LineCount | undefined {
    if (change.rangeLength > editContextLength || change.text.length > editContextLength || change.text.includes("<")) {
      return;
    }
    const start = change.range.start.character;
    const end = start + change.rangeLength;
    const before = previous.text.slice(Math.max(0, start - editContextLength), start);
    const after = previous.text.slice(end, end + editContextLength);
    // Whitespace and whole Han characters bound the context needed for both counts.
    const left = /[^\s\p{Unified_Ideograph}]*$/u.exec(before)![0];
    const right = /^[^\s\p{Unified_Ideograph}]*/u.exec(after)![0];
    if ((left.length === before.length && start > before.length) ||
      (right.length === after.length && end + after.length < previous.text.length) ||
      /[\uD800-\uDBFF]$/.test(before) || /^[\uDC00-\uDFFF]/.test(after)) {
      return;
    }
    const removed = this.counter.count(left + previous.text.slice(start, end) + right);
    const inserted = this.counter.count(left + change.text + right);
    const wordCount = previous.wordCount + inserted - removed;
    return current.length >= longLineLength ? { text: current, wordCount } : wordCount;
  }

  private *scan(document: TextDocument): WordScan<Analysis> {
    const version = document.version;
    const cached = this.documents.get(document);
    const edit = cached?.pendingEdit?.version === version ? cached.pendingEdit : undefined;
    const first = edit?.first ?? 0;
    const counted = yield* this.scanLines(document, first, edit ? first + edit.inserted : document.lineCount);
    if (!counted) {
      // Removing a multiline tag can join text from different lines.
      return { version, wordCount: yield* this.countBlocks(removeHtmlTags(document.getText())) };
    }
    if (!edit || !cached?.lines) {
      return { version, ...counted };
    }
    let wordCount = cached.wordCount + counted.wordCount;
    const oldEnd = first + edit.removed;
    for (let index = first; index < oldEnd; index++) {
      wordCount -= lineWords(cached.lines[index]);
      if ((index + 1) % 4096 === 0) {
        yield;
      }
    }
    const lines = cached.lines.slice(0, first).concat(counted.lines, cached.lines.slice(oldEnd));
    return { version, wordCount, lines };
  }

  private *scanLines(document: TextDocument, first: number, end: number):
    WordScan<{ lines: LineCount[]; wordCount: number } | undefined> {
    const lines: LineCount[] = [];
    let wordCount = 0;
    let blockLength = 0;
    for (let i = first; i < end; i++) {
      const line = document.lineAt(i).text;
      const plain = this.visibleLine(line);
      if (plain === undefined) {
        return;
      }
      const count = plain.length > workBlockSize ? yield* this.countBlocks(plain) : this.counter.count(plain);
      // Change events omit deleted text, so retain the source for local edits of long lines.
      lines.push(line.length >= longLineLength && plain === line && !line.includes("<")
        ? { text: line, wordCount: count }
        : count);
      wordCount += count;
      blockLength += line.length + 1;
      if (blockLength >= workBlockSize || (i + 1) % 256 === 0) {
        blockLength = 0;
        yield;
      }
    }
    return { wordCount, lines };
  }

  private visibleLine(line: string): string | undefined {
    if (!line.includes("<")) {
      return line;
    }
    const plain = removeHtmlTags(line);
    return unfinishedTag.test(plain) ? undefined : plain;
  }

  private *countBlocks(text: string): WordScan {
    // A space or a completed ideograph is a safe place to interrupt either counting rule.
    const boundary = /[\s\p{Unified_Ideograph}]/gu;
    let count = 0;
    let start = 0;
    while (start + workBlockSize < text.length) {
      const window = text.slice(start, start + 2 * workBlockSize);
      boundary.lastIndex = workBlockSize;
      if (!boundary.exec(window)) {
        return count + (yield* this.counter.countInSlices(text.slice(start)));
      }
      const end = start + boundary.lastIndex;
      count += yield* this.counter.countInSlices(text.slice(start, end));
      start = end;
      yield;
    }
    return count + this.counter.count(text.slice(start));
  }
}
