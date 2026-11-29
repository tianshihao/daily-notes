import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { NotebookStatusBar } from "../src/widget/notebook_status_bar";

class RecordingItem implements vscode.StatusBarItem {
  private label = "";
  textWrites = 0;
  showCalls = 0;
  hideCalls = 0;
  name: string | undefined;
  tooltip: vscode.StatusBarItem["tooltip"] = undefined;
  color = undefined;
  backgroundColor = undefined;
  command: vscode.StatusBarItem["command"] = undefined;
  accessibilityInformation = undefined;
  visible = false;
  disposed = false;

  constructor(readonly id: string, readonly alignment: vscode.StatusBarAlignment, readonly priority: number) {}

  get text(): string { return this.label; }
  set text(value: string) { this.label = value; this.textWrites++; }
  show(): void { this.visible = true; this.showCalls++; }
  hide(): void { this.visible = false; this.hideCalls++; }
  dispose(): void { this.disposed = true; }
}

suite("Notebook status bar", () => {
  const options = {
    notebookName: "", showDocumentStats: true, showGitStatus: true,
    enableGit: true, autoCommit: true, autoSync: false,
  };
  let document: vscode.TextDocument;
  let items: RecordingItem[];
  let statusBar: NotebookStatusBar;

  function createBar(analyzer?: ConstructorParameters<typeof NotebookStatusBar>[1]): NotebookStatusBar {
    return new NotebookStatusBar((id, alignment, priority) => {
      const item = new RecordingItem(id, alignment, priority);
      items.push(item);
      return item;
    }, analyzer);
  }

  suiteSetup(async () => {
    document = await vscode.workspace.openTextDocument({ language: "markdown", content: "今天讨论计划" });
  });

  setup(() => {
    items = [];
  });

  test("orders the two status items and routes their clicks independently", () => {
    statusBar = createBar();
    statusBar.render(document, options);
    assert.equal(items.length, 2);
    const [stats, git] = items;
    assert.equal(stats.id, "dailyNotes.notebookStatus");
    assert.equal(stats.command, "daily-notes.showStatusBarActions");
    assert.equal(stats.name, "Daily Notes: Document Stats");
    assert.equal(stats.alignment, vscode.StatusBarAlignment.Left);
    assert.equal(stats.text, "Words: 6 · Language: zh");
    assert.equal(stats.visible, true);
    assert.equal(git.id, "dailyNotes.gitStatus");
    assert.equal(git.command, "daily-notes.showGitActions");
    assert.equal(git.name, "Daily Notes: Git Status");
    assert.equal(git.alignment, stats.alignment);
    assert.ok(stats.priority > git.priority);
    assert.equal(git.text, "Git: On · Auto Commit: On · Auto Sync: Off");
    assert.equal(git.visible, true);

    statusBar.render(document, { ...options, enableGit: false, autoSync: true });
    assert.equal(git.text, "Git: Off");
    assert.equal(git.command, stats.command);
    assert.equal(git.visible, true);
    statusBar.dispose();
    assert.equal(stats.disposed, true);
    assert.equal(git.disposed, true);
  });

  test("prefixes the first visible item with the notebook name and hides both outside the notebook", () => {
    statusBar = createBar();
    const named = { ...options, notebookName: "日记" };
    statusBar.render(document, named);
    const [stats, git] = items;
    assert.equal(stats.visible, true);
    assert.equal(stats.text, "日记  |  Words: 6 · Language: zh");
    assert.equal(git.visible, true);
    assert.equal(git.text, "Git: On · Auto Commit: On · Auto Sync: Off");

    statusBar.render(document, { ...named, showDocumentStats: false });
    assert.equal(stats.visible, false);
    assert.equal(git.visible, true);
    assert.equal(git.text, "日记  |  Git: On · Auto Commit: On · Auto Sync: Off");

    statusBar.render(document, { ...named, showGitStatus: false });
    assert.equal(stats.visible, true);
    assert.equal(stats.text, "日记  |  Words: 6 · Language: zh");
    assert.equal(git.visible, false);

    statusBar.render(document, { ...named, showDocumentStats: false, showGitStatus: false });
    assert.equal(stats.visible, false);
    assert.equal(git.visible, false);

    statusBar.render(document, named);
    statusBar.render(undefined, named);
    assert.equal(stats.visible, false);
    assert.equal(git.visible, false);

    statusBar.render(document, { ...named, notebookName: "My $(book)", showGitStatus: false });
    assert.equal(stats.text, "My \\$(book)  |  Words: 6 · Language: zh");

    statusBar.render(document, { ...named, notebookName: " \t " });
    assert.equal(stats.visible, true);
    assert.equal(stats.text, "Words: 6 · Language: zh");
    assert.equal(git.visible, true);
    assert.equal(git.text, "Git: On · Auto Commit: On · Auto Sync: Off");
    statusBar.dispose();
  });

  test("only publishes changed status text or visibility", () => {
    statusBar = createBar();
    statusBar.render(document, options);
    statusBar.render(document, options);
    statusBar.render(document, { ...options, autoSync: true });
    const [stats, git] = items;
    assert.deepEqual([stats.textWrites, git.textWrites], [1, 2]);
    assert.deepEqual([stats.showCalls, git.showCalls], [1, 1]);

    statusBar.render(undefined, options);
    statusBar.render(undefined, options);
    assert.deepEqual([stats.hideCalls, git.hideCalls], [1, 1]);
    statusBar.dispose();
  });

  test("cancels hidden and superseded analyses and keeps the latest Git display", async () => {
    const other = await vscode.workspace.openTextDocument({ content: "A different note" });
    const jobs: { signal: AbortSignal; finish: () => void }[] = [];
    const completed: vscode.TextDocument[] = [];
    statusBar = createBar({
      prepare(_document, signal) {
        return new Promise<void>(finish => jobs.push({ signal, finish }));
      },
      analyze(document) {
        completed.push(document);
        return { wordCount: 3, language: "en" };
      },
      recordChanges() {},
    });
    const [stats, git] = items;
    const hidden = { ...options, showDocumentStats: false };
    statusBar.render(document, hidden);
    assert.equal(jobs.length, 0);
    assert.deepEqual(completed, []);

    statusBar.render(document, options);
    assert.equal(stats.text, "Words: … · Language: …");
    statusBar.render(document, hidden);
    assert.ok(jobs[0].signal.aborted);
    jobs[0].finish();
    await Promise.resolve();
    assert.deepEqual(completed, []);
    assert.equal(stats.visible, false);
    assert.match(git.text, /^Git: On/);

    statusBar.render(document, options);
    statusBar.render(other, options);
    assert.ok(jobs[1].signal.aborted);
    statusBar.render(other, { ...options, notebookName: "Journal", enableGit: false });
    assert.equal(jobs.length, 3);
    assert.equal(stats.text, "Journal  |  Words: … · Language: …");
    assert.equal(git.text, "Git: Off");
    jobs[1].finish();
    jobs[2].finish();
    await Promise.resolve();
    assert.deepEqual(completed, [other]);
    assert.equal(stats.text, "Journal  |  Words: 3 · Language: en");
    assert.equal(git.text, "Git: Off");

    statusBar.render(document, options);
    statusBar.render(undefined, { ...options, notebookName: "Journal" });
    assert.ok(jobs[3].signal.aborted);
    jobs[3].finish();
    await Promise.resolve();
    assert.equal(stats.visible, false);
    assert.equal(git.visible, false);
    assert.deepEqual(completed, [other]);

    statusBar.render(document, options);
    statusBar.dispose();
    assert.ok(jobs[4].signal.aborted);
    jobs[4].finish();
    await Promise.resolve();
    assert.deepEqual(completed, [other]);
  });

  test("reflects edits made while document statistics were hidden", async () => {
    const note = await vscode.workspace.openTextDocument({ content: "One two" });
    statusBar = createBar();
    statusBar.render(note, options);
    assert.match(items[0].text, /^Words: 2 /);
    statusBar.render(note, { ...options, showDocumentStats: false });
    const edit = new vscode.WorkspaceEdit();
    edit.insert(note.uri, note.lineAt(0).range.end, " 今天");
    assert.ok(await vscode.workspace.applyEdit(edit));
    statusBar.render(note, options);
    assert.match(items[0].text, /^Words: 4 /);
    statusBar.dispose();
  });

  test("debounces edits and cancels pending refreshes when leaving the notebook", async () => {
    const note = await vscode.workspace.openTextDocument({ content: "One" });
    let finishFirst!: () => void;
    let onAnalyze!: (version: number) => void;
    const updated = new Promise<number>(resolve => { onAnalyze = resolve; });
    const firstVersion = note.version;
    let preparedVersion = firstVersion;
    statusBar = createBar({
      prepare(document) {
        preparedVersion = document.version;
        if (document.version === firstVersion) {
          return new Promise<void>(resolve => { finishFirst = resolve; });
        }
      },
      analyze() {
        onAnalyze(preparedVersion);
        return { wordCount: 2, language: "en" };
      },
      recordChanges() {},
    });
    statusBar.render(note, options);
    const listener = vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document === note && event.contentChanges.length) {
        statusBar.scheduleEdit(event, options);
      }
    });
    try {
      const edit = new vscode.WorkspaceEdit();
      edit.insert(note.uri, note.lineAt(0).range.end, " two");
      assert.ok(await vscode.workspace.applyEdit(edit));
      finishFirst();
      assert.equal(await updated, note.version);
      assert.match(items[0].text, /^Words: 2 /);

      const lastAnalyzedVersion = note.version;
      const nextEdit = new vscode.WorkspaceEdit();
      nextEdit.insert(note.uri, note.lineAt(0).range.end, " three");
      assert.ok(await vscode.workspace.applyEdit(nextEdit));
      statusBar.render(undefined, options);
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(preparedVersion, lastAnalyzedVersion);
      assert.equal(items[0].visible, false);
    } finally {
      listener.dispose();
      statusBar.dispose();
    }
  });

  test("updates the word count before refreshing language and uses the latest status settings", async () => {
    const note = await vscode.workspace.openTextDocument({ content: "One" });
    const initialVersion = note.version;
    const refreshes: boolean[] = [];
    let wordsUpdated!: () => void;
    let languageUpdated!: () => void;
    const wordsReady = new Promise<void>(resolve => { wordsUpdated = resolve; });
    const languageReady = new Promise<void>(resolve => { languageUpdated = resolve; });
    statusBar = createBar({
      prepare() { return undefined; },
      analyze(document, refreshLanguage = true) {
        refreshes.push(refreshLanguage);
        if (document.version === initialVersion) {
          return { wordCount: 1, language: "en" };
        }
        if (refreshLanguage) {
          languageUpdated();
          return { wordCount: 4, language: "zh" };
        }
        wordsUpdated();
        return { wordCount: 4, language: "en" };
      },
      recordChanges() {},
    });
    statusBar.render(note, options);
    const listener = vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document === note && event.contentChanges.length) {
        statusBar.scheduleEdit(event, options);
      }
    });
    try {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(note.uri, note.lineAt(0).range, "今天下雨");
      assert.ok(await vscode.workspace.applyEdit(edit));
      await wordsReady;
      assert.match(items[0].text, /^Words: 4 · Language: en/);

      statusBar.render(note, { ...options, notebookName: "Journal", enableGit: false });
      assert.deepEqual(refreshes, [true, false, false]);
      await languageReady;
      assert.equal(items[0].text, "Journal  |  Words: 4 · Language: zh");
      assert.equal(items[1].text, "Git: Off");
      assert.deepEqual(refreshes, [true, false, false, true]);
    } finally {
      listener.dispose();
      statusBar.dispose();
    }
  });
});
