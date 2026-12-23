import * as assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import * as vscode from "vscode";

suite("Zen Mode+", function () {
  this.timeout(30000);

  const toggle = "daily-notes.toggleZenMode";
  let active = false;

  async function toggleZen() {
    await vscode.commands.executeCommand(toggle);
    active = !active;
  }

  const expected = {
    "editor.scrollbar.horizontal": "hidden",
    "editor.scrollbar.vertical": "hidden",
    "window.title": "\u200b",
    "window.commandCenter": false,
    "editor.lineNumbers": "off",
    "zenMode.showTabs": "none",
    "workbench.editor.editorActionsLocation": "hidden",
    "breadcrumbs.enabled": false,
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
      if (active) {
        await toggleZen();
      }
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
    await toggleZen();
    assert.ok(existsSync(settings));
    await toggleZen();
    assert.ok(!existsSync(settings), "Zen should clean up the empty settings file it created.");
  });

  test("restores Markdown-specific scrollbars without changing the global preference", async () => {
    const key = "editor.scrollbar.vertical";
    const markdown = () => vscode.workspace.getConfiguration(undefined, document);
    const original = markdown().inspect(key);
    try {
      await markdown().update(key, "visible", vscode.ConfigurationTarget.Workspace, true);
      await toggleZen();
      assert.equal(markdown().get(key), "hidden");
      await toggleZen();
      assert.equal(markdown().inspect(key)?.workspaceLanguageValue, "visible");
      assert.equal(markdown().inspect(key)?.globalLanguageValue, original?.globalLanguageValue);
    } finally {
      await markdown().update(key, original?.workspaceLanguageValue, vscode.ConfigurationTarget.Workspace, true);
    }
  });

  test("keeps a long Markdown note editable and scrollable and restores workspace settings", async () => {
    await update("zenMode.showTabs", "single");
    const before = workspaceValues();

    await toggleZen();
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

    await toggleZen();
    assert.deepEqual(workspaceValues(), before);
  });

  test("preserves changes made during Zen Mode+ across repeated exits", async () => {
    await update("editor.scrollbar.vertical", "auto");
    const before = workspaceValues();
    await toggleZen();
    assert.equal(workspaceValues()["editor.scrollbar.vertical"], "hidden");
    await update("editor.scrollbar.vertical", "visible");
    const changed = { ...before, "editor.scrollbar.vertical": "visible" };
    await toggleZen();
    assert.deepEqual(workspaceValues(), changed);
    await toggleZen();
    await toggleZen();
    assert.deepEqual(workspaceValues(), changed);
  });

  test("respects native Zen preferences, Markdown wrapping and CodeLens", async () => {
    const preferences = {
      "zenMode.centerLayout": false,
      "zenMode.hideLineNumbers": false,
      "workbench.panel.opensMaximized": "never",
      "editor.lineNumbers": "relative",
      "editor.codeLens": true,
      "editor.wordWrap": "bounded",
      "editor.wordWrapColumn": 80,
    };
    const config = () => vscode.workspace.getConfiguration(undefined, document);
    const before = Object.keys(preferences).map(key => [key, config().inspect(key)?.workspaceValue] as const);
    const fullScreen = config().get("zenMode.fullScreen");
    const originalWrap = config().inspect("editor.wordWrap")?.workspaceLanguageValue;
    try {
      for (const [key, value] of Object.entries(preferences)) {
        await update(key, value);
      }
      await config().update("editor.wordWrap", "bounded", vscode.ConfigurationTarget.Workspace, true);
      await toggleZen();
      for (const [key, value] of Object.entries(preferences)) {
        assert.equal(config().get(key), value, key);
      }
      assert.equal(config().get("zenMode.fullScreen"), fullScreen);
      assert.equal(config().get("editor.scrollbar.vertical"), "hidden");
    } finally {
      if (active) {
        await toggleZen();
      }
      await config().update("editor.wordWrap", originalWrap, vscode.ConfigurationTarget.Workspace, true);
      for (const [key, value] of before) {
        await update(key, value);
      }
    }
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
    await toggleZen();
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
      await toggleZen();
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
    const panel = vscode.workspace.getConfiguration().get("workbench.panel.opensMaximized");
    await toggleZen();
    try {
      await vscode.commands.executeCommand("workbench.action.terminal.toggleTerminal");
      await waitFor(() => !!vscode.window.activeTerminal, "The native terminal should open.");
      assert.equal(vscode.workspace.getConfiguration().get("workbench.panel.opensMaximized"), panel);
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

  test("only Toggle Zen Mode+ exits after modal editors change line numbers", async () => {
    const editor = await vscode.window.showTextDocument(document);
    const before = workspaceValues();
    await toggleZen();
    assert.ok(!(await vscode.commands.getCommands()).includes("daily-notes.exitZenMode"));
    for (const lineNumbers of [vscode.TextEditorLineNumbersStyle.On, vscode.TextEditorLineNumbersStyle.Relative]) {
      editor.options = { lineNumbers };
      await waitFor(() => editor.options.lineNumbers === vscode.TextEditorLineNumbersStyle.Off,
        "Zen Mode+ should keep line numbers hidden when the input mode changes.");
      assert.equal(workspaceValues()["editor.scrollbar.vertical"], "hidden");
    }
    await toggleZen();
    assert.deepEqual(workspaceValues(), before);
  });

  test("applies title and editor settings together, then restores the original file exactly", async () => {
    await update("window.title", "Journal");
    const file = vscode.Uri.joinPath(document.uri, "..", ".vscode", "settings.json").fsPath;
    const originalText = await readFile(file, "utf8");
    const updates: vscode.ConfigurationChangeEvent[] = [];
    const listener = vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration("window.title") || event.affectsConfiguration("editor.scrollbar.vertical")) {
        updates.push(event);
      }
    });
    try {
      await toggleZen();
      assert.equal(updates.length, 1);
      assert.equal(vscode.workspace.getConfiguration().get("window.title"), "\u200b");
      assert.equal(vscode.workspace.getConfiguration().get("editor.scrollbar.vertical"), "hidden");
      await toggleZen();
      assert.equal(updates.length, 2);
      assert.equal(vscode.workspace.getConfiguration().get("window.title"), "Journal");
      assert.equal(await readFile(file, "utf8"), originalText);
    } finally {
      listener.dispose();
    }
  });
});
