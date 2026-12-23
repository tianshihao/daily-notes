import * as assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import * as vscode from "vscode";

suite("Zen Mode+", function () {
  this.timeout(30000);

  const toggle = "daily-notes.toggleZenMode";
  const exit = "daily-notes.exitZenMode";
  const expected = {
    "workbench.panel.opensMaximized": "always",
    "editor.scrollbar.horizontal": "hidden",
    "editor.scrollbar.vertical": "hidden",
    "zenMode.fullScreen": false,
    "zenMode.showTabs": "none",
    "breadcrumbs.enabled": false,
    "editor.minimap.enabled": false,
  };
  let document: vscode.TextDocument;
  let original: Record<string, unknown>;

  function workspaceValues() {
    const config = vscode.workspace.getConfiguration();
    return Object.fromEntries(Object.keys(expected).map(key => [key, config.inspect(key)?.workspaceValue]));
  }

  function update(key: string, value: unknown) {
    return vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Workspace);
  }

  async function waitFor(condition: () => boolean, message: string) {
    const deadline = Date.now() + 5000;
    while (!condition() && Date.now() < deadline) {
      await delay(25);
    }
    assert.ok(condition(), message);
  }

  suiteSetup(async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, "The extension test runner must open a workspace folder.");
    const note = vscode.Uri.joinPath(folder.uri, "zen-mode-test.md");
    await writeFile(note.fsPath, "# Long note\n" + "Paragraph\n".repeat(1500) + "End", { flag: "wx" });
    document = await vscode.workspace.openTextDocument(note);
    await vscode.window.showTextDocument(document, { preview: false });
    original = workspaceValues();
  });

  teardown(async () => {
    try {
      await vscode.commands.executeCommand(exit);
    } finally {
      for (const [key, value] of Object.entries(workspaceValues())) {
        if (value !== original[key]) {
          await update(key, original[key]);
        }
      }
    }
  });

  suiteTeardown(async () => {
    if (document) {
      if (document.isDirty) {
        await document.save();
      }
      const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(
        item => item.input instanceof vscode.TabInputText && item.input.uri.toString() === document.uri.toString()
      );
      if (tab) {
        await vscode.window.tabGroups.close(tab);
      }
      await unlink(document.uri.fsPath);
    }
  });

  test("does not leave a settings file in a clean notebook", async function () {
    const settings = vscode.Uri.joinPath(document.uri, "..", ".vscode", "settings.json").fsPath;
    if (existsSync(settings)) {
      this.skip();
    }
    await vscode.commands.executeCommand(toggle);
    assert.ok(existsSync(settings));
    await vscode.commands.executeCommand(exit);
    assert.ok(!existsSync(settings), "Zen should clean up the empty settings file it created.");
  });

  test("restores Markdown-specific scrollbars without changing the global preference", async () => {
    const key = "editor.scrollbar.vertical";
    const markdown = () => vscode.workspace.getConfiguration(undefined, document);
    const original = markdown().inspect(key);
    try {
      await markdown().update(key, "visible", vscode.ConfigurationTarget.Workspace, true);
      await vscode.commands.executeCommand(toggle);
      assert.equal(markdown().get(key), "hidden");
      await vscode.commands.executeCommand(exit);
      assert.equal(markdown().inspect(key)?.workspaceLanguageValue, "visible");
      assert.equal(markdown().inspect(key)?.globalLanguageValue, original?.globalLanguageValue);
    } finally {
      await markdown().update(key, original?.workspaceLanguageValue, vscode.ConfigurationTarget.Workspace, true);
    }
  });

  test("keeps a long Markdown note editable and scrollable and restores workspace settings", async () => {
    await update("workbench.panel.opensMaximized", "never");
    await update("zenMode.showTabs", "single");
    await update("editor.minimap.enabled", undefined);
    const before = workspaceValues();

    await vscode.commands.executeCommand(toggle);
    assert.ok((await vscode.commands.getCommands()).includes("daily-notes.toggleZenBlur"));
    const config = vscode.workspace.getConfiguration();
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(config.get(key), value, key);
    }

    const editor = vscode.window.visibleTextEditors.find(item => item.document === document);
    assert.ok(editor);
    const last = document.lineAt(document.lineCount - 1).range;
    const atEnd = () => editor.visibleRanges.some(range => range.contains(last.start));
    assert.ok(!atEnd());
    editor.revealRange(last, vscode.TextEditorRevealType.InCenter);
    await waitFor(atEnd, "The last paragraph should scroll into view.");
    assert.ok(await editor.edit(edit => edit.insert(last.end, "!")));
    assert.equal(document.lineAt(last.end.line).text, "End!");

    await vscode.commands.executeCommand(toggle);
    assert.deepEqual(workspaceValues(), before);
  });

  test("preserves changes made during Zen Mode+ across repeated exits", async () => {
    await update("editor.scrollbar.vertical", "auto");
    const before = workspaceValues();
    await vscode.commands.executeCommand(toggle);
    assert.equal(workspaceValues()["editor.scrollbar.vertical"], "hidden");
    await update("editor.scrollbar.vertical", "visible");
    const changed = { ...before, "editor.scrollbar.vertical": "visible" };
    await vscode.commands.executeCommand(exit);
    assert.deepEqual(workspaceValues(), changed);
    await vscode.commands.executeCommand(exit);
    assert.deepEqual(workspaceValues(), changed);
  });

  test("keeps the dirty native editor, selection and tab when the host has no blur support", async function () {
    if ((await vscode.commands.getCommands()).includes("workbench.action.toggleZenEditorBlur")) {
      this.skip();
    }
    const editor = await vscode.window.showTextDocument(document);
    const cursor = new vscode.Position(500, 2);
    editor.selection = new vscode.Selection(cursor, cursor);
    assert.ok(await editor.edit(edit => edit.insert(document.lineAt(1000).range.end, " abc")));
    const text = document.getText();
    const group = vscode.window.tabGroups.activeTabGroup;
    const before = group.tabs.length;
    await vscode.commands.executeCommand(toggle);
    await vscode.commands.executeCommand("daily-notes.toggleZenBlur");
    assert.ok(vscode.window.activeTextEditor === editor);
    assert.ok(group.activeTab?.input instanceof vscode.TabInputText);
    assert.ok(editor.selection.active.isEqual(cursor));
    assert.equal(group.tabs.length, before);
    assert.equal(document.getText(), text);
    assert.ok(document.isDirty);
    assert.equal(workspaceValues()["zenMode.showTabs"], "none");
  });

  test("uses the workbench blur command without replacing the editor or intercepting save", async function () {
    const command = "workbench.action.toggleZenEditorBlur";
    if ((await vscode.commands.getCommands()).includes(command)) {
      this.skip();
    }
    const editor = await vscode.window.showTextDocument(document);
    let toggles = 0;
    const host = vscode.commands.registerCommand(command, () => ++toggles % 2 ? "on" : "off");
    try {
      await vscode.commands.executeCommand("daily-notes.toggleZenBlur");
      assert.equal(toggles, 0);
      await vscode.commands.executeCommand(toggle);
      await vscode.commands.executeCommand("daily-notes.toggleZenBlur");
      assert.equal(toggles, 1);
      assert.ok(vscode.window.activeTextEditor === editor);
      assert.ok(await editor.edit(edit => edit.insert(document.lineAt(2).range.end, " 🌙")));
      await vscode.commands.executeCommand("workbench.action.files.save");
      assert.equal(document.isDirty, false);
      assert.equal(await readFile(document.uri.fsPath, "utf8"), document.getText());
      await vscode.commands.executeCommand("daily-notes.toggleZenBlur");
      assert.equal(toggles, 2);
      assert.ok(vscode.window.activeTextEditor === editor);
    } finally {
      host.dispose();
    }
  });

  test("opens the native terminal in the panel and keeps Zen Mode+ when it closes", async () => {
    await vscode.window.showTextDocument(document);
    const existing = new Set(vscode.window.terminals);
    await vscode.commands.executeCommand(toggle);
    try {
      await vscode.commands.executeCommand("workbench.action.terminal.toggleTerminal");
      await waitFor(() => !!vscode.window.activeTerminal, "The native terminal should open.");
      assert.equal(vscode.workspace.getConfiguration().get("workbench.panel.opensMaximized"), "always");
      await vscode.commands.executeCommand("workbench.action.closePanel");
      await waitFor(() => vscode.window.activeTextEditor?.document === document, "The note should reappear.");
      assert.equal(workspaceValues()["editor.scrollbar.vertical"], "hidden");
    } finally {
      for (const terminal of vscode.window.terminals) {
        if (!existing.has(terminal)) {
          terminal.dispose();
        }
      }
    }
  });

  test("restores temporary settings when the native editor leaves Zen Mode from the menu", async () => {
    const editor = await vscode.window.showTextDocument(document);
    const before = workspaceValues();
    await vscode.commands.executeCommand(toggle);
    await waitFor(() => editor.options.lineNumbers === vscode.TextEditorLineNumbersStyle.Off, "Line numbers should disappear.");
    await vscode.commands.executeCommand("workbench.action.toggleZenMode");
    await waitFor(() => workspaceValues()["editor.scrollbar.vertical"] === before["editor.scrollbar.vertical"],
      "Leaving native Zen should restore the scrollbars.");
    await vscode.commands.executeCommand(exit);
    assert.deepEqual(workspaceValues(), before);
  });
});
