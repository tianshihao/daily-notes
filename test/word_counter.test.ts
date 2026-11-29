import * as assert from "node:assert/strict";
import { WordCounter } from "../src/document_analysis/word_counter";

suite("Word count", () => {
  test("counts Han code points and letter-containing words in mixed Markdown text", () => {
    const counter = new WordCounter();
    const text = "中文，𠀀﨎。word-word _foo2bar_ don't a;1 1;2b 3007";
    assert.equal(counter.count(text), 10);
    assert.equal(counter.count("𠀀".repeat(9000)), 9000);
  });

  test("counts a long Han-only note and handles mixed characters at its edges", () => {
    const counter = new WordCounter();
    const text = "汉㐀".repeat(1500);
    assert.equal(counter.count(text), 3000);
    assert.equal(counter.count(text + "𠀀。456 note"), 3002);
  });

  test("uses the host's Unicode word boundaries for ambiguous and non-ASCII words", () => {
    const counter = new WordCounter();
    const segmenter = new Intl.Segmenter("en", { granularity: "word" });
    for (const text of ["a.b:c", "école—café", "a\u0301-b", "1a2.3b", "ภาษาไทย", "👩‍💻developer"]) {
      const expected = [...segmenter.segment(text)]
        .filter(({ segment, isWordLike }) => isWordLike && /\p{L}/u.test(segment)).length;
      assert.equal(counter.count(text), expected, text);
    }
  });

  test("yields while counting a long run without changing its word count", () => {
    const counter = new WordCounter();
    const text = "été—".repeat(2600);
    const scan = counter.countInSlices(text);
    let step = scan.next();
    assert.equal(step.done, false);
    while (!step.done) {
      step = scan.next();
    }
    assert.equal(step.value, 2600);
    assert.equal(counter.count(text), step.value);
  });
});
