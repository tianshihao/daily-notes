import * as assert from "node:assert/strict";
import { unlink, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import * as vscode from "vscode";

async function waitFor(condition: () => boolean, message: string) {
  const deadline = Date.now() + 5000;
  while (!condition() && Date.now() < deadline) {
    await delay(25);
  }
  assert.ok(condition(), message);
}

if (process.env.DAILY_NOTES_TEST_NEOVIM === "1") {
  suite("Zen Mode+ with VSCode Neovim", function () {
    this.timeout(45000);

    test("keeps Zen Mode+ active when Ctrl+C and Escape leave Insert mode", async () => {
      const neovim = vscode.extensions.getExtension("asvetliakov.vscode-neovim");
      assert.ok(neovim, "The Neovim integration test requires asvetliakov.vscode-neovim.");
      const folder = vscode.workspace.workspaceFolders?.[0];
      assert.ok(folder);
      const note = vscode.Uri.joinPath(folder.uri, "zen-neovim-test.md");
      await writeFile(note.fsPath, "# Journal\nFirst\nSecond\n", { flag: "wx" });
      const document = await vscode.workspace.openTextDocument(note);
      const editor = await vscode.window.showTextDocument(document, { preview: false });
      const execute = vscode.commands.executeCommand;

      let active = false;
      const toggle = "daily-notes.toggleZenMode";
      const bindings: { key: string; command: string; when: string }[] = neovim.packageJSON.contributes.keybindings;
      const ctrlC = bindings.find(entry => entry.key === "ctrl+c" && entry.when.includes("neovim.ctrlKeysInsert.c"));
      assert.ok(ctrlC, "Expected the Neovim Ctrl+C binding for Insert mode.");

      async function append(line: number, text: string, leaveInsert: string) {
        assert.ok(vscode.window.activeTextEditor === editor, "Expected the original text editor.");
        const start = document.lineAt(line).text;
        const at = (column: number) => editor.selection.active.isEqual(new vscode.Position(line, column));
        await execute("vscode-neovim.send", "j0");
        await waitFor(() => at(0), "Normal mode should move to the next line.");
        await execute("vscode-neovim.send", "A");
        await waitFor(() => at(start.length), "A should enter insert mode at the end of the line.");
        await execute("type", { text });
        await waitFor(() => document.lineAt(line).text === start + text, "Insert mode should write to the note.");
        await execute(leaveInsert);
        await waitFor(() => at(start.length + text.length - 1), "Leaving Insert mode should move back one character.");
      }

      try {
        await neovim.activate();
        await execute(toggle);
        active = true;
        await append(1, " 日出", ctrlC.command);
        await execute("daily-notes.toggleZenBlur");
        assert.equal(vscode.workspace.getConfiguration(undefined, document).get("editor.scrollbar.vertical"), "hidden");
        await append(2, " 月升", "vscode-neovim.escape");
        assert.equal(vscode.workspace.getConfiguration(undefined, document).get("editor.lineNumbers"), "off");
        assert.equal(vscode.workspace.getConfiguration().get("window.title"), "\u200b");
        if (process.env.DAILY_NOTES_TEST_NATIVE_BLUR === "1") {
          const native = "workbench.action.toggleZenEditorBlur";
          assert.equal(await execute(native), "off", "Glass should have stayed on while typing.");
          assert.equal(await execute(native), "on");
        }
        await execute(toggle);
        active = false;
        assert.ok(vscode.window.activeTextEditor === editor);
        assert.equal(document.getText(), "# Journal\nFirst 日出\nSecond 月升\n");
        assert.ok(document.isDirty);
        await execute("vscode-neovim.send", "gg0");
        await waitFor(() => editor.selection.active.isEqual(new vscode.Position(0, 0)), "gg should work after exit.");
      } finally {
        if (active) {
          await execute(toggle);
        }
        if (document.isDirty) {
          await document.save();
        }
        const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(item =>
          item.input instanceof vscode.TabInputText && item.input.uri.toString() === note.toString());
        if (tab) {
          await vscode.window.tabGroups.close(tab);
        }
        await unlink(note.fsPath);
      }
    });
  });
}
