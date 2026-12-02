import * as assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { appendNoteText, ensureNoteFile } from "../src/notes/note_file";

suite("Quick capture", () => {
  const entry = "A quick note";
  let root: string;

  setup(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "daily-notes-capture-")));
  });

  teardown(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });

  test("registers the command and appends to a new note without revealing it", async () => {
    const extension = vscode.extensions.getExtension("tianshihao.daily-notes");
    assert.ok(extension);
    await extension.activate();
    assert.ok((await vscode.commands.getCommands()).includes("daily-notes.appendToTodaysNote"));

    const other = vscode.Uri.file(join(root, "other.md"));
    await writeFile(other.fsPath, "# Open editor\n");
    const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(other));
    try {
      const note = await ensureNoteFile(root, "2026-12-02.md", async () => "# From the daily template\n");
      await appendNoteText(note, entry);
      assert.equal(await readFile(note.fsPath, "utf8"), "# From the daily template\n\n" + entry + "\n");
      assert.equal(vscode.window.activeTextEditor, editor);
    } finally {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (tab?.input instanceof vscode.TabInputText && tab.input.uri.toString() === other.toString()) {
        await vscode.window.tabGroups.close(tab);
      }
    }
  });

  const examples = [
    { label: "without a final newline", original: "Earlier", expected: `Earlier\n\n${entry}\n` },
    { label: "with one final newline", original: "Earlier\n", expected: `Earlier\n\n${entry}\n` },
    { label: "with a blank line already present", original: "Earlier\n\n", expected: `Earlier\n\n${entry}\n` },
    { label: "with an unfinished whitespace-only line", original: "Earlier\n  ", expected: `Earlier\n  \n${entry}\n` },
    { label: "using CRLF", original: "Earlier\r\n", expected: `Earlier\r\n\r\n${entry}\r\n` },
    { label: "with no previous content", original: "", expected: entry + "\n" },
  ];

  for (const { label, original, expected } of examples) {
    test(`adds the required separation ${label}`, async () => {
      const note = vscode.Uri.file(join(root, "2026-12-02.md"));
      await writeFile(note.fsPath, original);
      const document = await vscode.workspace.openTextDocument(note);
      const expectedContent = !original.includes("\n") && document.eol === vscode.EndOfLine.CRLF
        ? expected.replace(/\n/gu, "\r\n") : expected;
      await appendNoteText(note, entry);
      assert.equal(await readFile(note.fsPath, "utf8"), expectedContent);
    });
  }

  test("adds a blank line after unsaved text and leaves the document dirty", async () => {
    const note = vscode.Uri.file(join(root, "2026-12-02.md"));
    const onDisk = "Earlier\n";
    await writeFile(note.fsPath, onDisk);
    const document = await vscode.workspace.openTextDocument(note);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(note, new vscode.Position(1, 0), "Unsaved text");
    assert.equal(await vscode.workspace.applyEdit(edit), true);
    try {
      await appendNoteText(note, entry);
      assert.equal(document.getText(), `Earlier\nUnsaved text\n\n${entry}\n`);
      assert.equal(document.isDirty, true);
      assert.equal(await readFile(note.fsPath, "utf8"), onDisk);
    } finally {
      await document.save();
    }
  });
});
