import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { BackgroundWordCounter } from "../src/document_analysis/background_word_counter";
import { DocumentAnalyzer } from "../src/document_analysis/document_analyzer";
import { WordCounter } from "../src/document_analysis/word_counter";

suite("Document analysis regressions", () => {
  test("can cancel and retry a background word count", async () => {
    const longRun = "l’alphabet—café!".repeat(4_000);
    const document = await vscode.workspace.openTextDocument({ content: longRun, language: "markdown" });
    const analyzer = new DocumentAnalyzer();
    const controller = new AbortController();

    setImmediate(() => controller.abort());
    const cancelled = analyzer.prepare(document, controller.signal);
    assert.ok(cancelled);
    await cancelled;

    const retry = analyzer.prepare(document, new AbortController().signal);
    assert.ok(retry);
    await retry;
    assert.equal(analyzer.analyze(document, false).wordCount, 8_000);
  });

  test("removes a multiline tag with a slash after its name", async () => {
    const document = await vscode.workspace.openTextDocument({
      content: 'one<span/\n class="skip">two',
      language: "markdown",
    });

    assert.equal(new DocumentAnalyzer().analyze(document, false).wordCount, 1);
  });

  test("cancels an offloaded count and retries with the same result as a local count", async () => {
    const worker = new BackgroundWordCounter();
    const controller = new AbortController();
    const text = "𠮷 café すもも ".repeat(2_000);
    try {
      const pending = worker.count(text, controller.signal);
      controller.abort();
      await assert.rejects(pending, { name: "AbortError" });

      const count = await worker.count(text, new AbortController().signal);
      assert.equal(count, new WordCounter().count(text));
    } finally {
      worker.dispose();
    }
  });
});
