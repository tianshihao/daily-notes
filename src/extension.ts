import { createNoteContent, openNoteTemplate } from "./notes/templates";
import { setUpNotebook } from "./notes/notebook_setup";
import { getNotePeriod, notePeriodFromFilename, type NotePeriod } from "./notes/period";
import { NoteIndex, type AdjacentDirection } from "./notes/note_index";
import { appendNoteText, ensureNoteFile } from "./notes/note_file";
import { configManager } from "./config_manager/config_manager";
import { GitService } from "./git_service/git_service";
import { Logger } from "./utils/logger";
import { NotebookStatusBar, type NotebookStatusOptions } from "./widget/notebook_status_bar";
import { configureSyncRemote } from "./widget/git_remote_input";
import { ZenMode } from "./zen/zen_mode";
import { findWorkspaceDirectory, isExistingDirectory, isMarkdownFileInDirectory, matchWorkspaceDirectory } from "./utils/filesystem";
import { isValidCommitInterval, normalizeCommitInterval } from "./git_service/auto_commit";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

type NoteDirection = AdjacentDirection | "lastYear";

let zenMode: ZenMode | undefined;

export function deactivate() {
  return zenMode?.restore();
}

export async function activate(context: vscode.ExtensionContext) {
  const git = new GitService(() => zenMode?.settingsFile);
  zenMode = new ZenMode(context, git);
  await zenMode.restore();
  const noteIndex = new NoteIndex();
  let statusBar: NotebookStatusBar | undefined;
  let folder: vscode.WorkspaceFolder | undefined;
  let activeNote: vscode.TextDocument | undefined;
  let statusOptions: NotebookStatusOptions;
  let editorCheck = 0;
  let gitCheck: Promise<void> | undefined;
  let autoSyncSetup: Promise<void> | undefined;
  let pendingCapture = Promise.resolve();
  const navigation: { direction: NoteDirection; done: () => void }[] = [];

  function queueNavigation(direction: NoteDirection): Promise<void> {
    return new Promise(done => {
      navigation.push({ direction, done });
      if (navigation.length === 1) {
        void drainNavigation();
      }
    });
  }

  async function drainNavigation(): Promise<void> {
    while (navigation.length) {
      let count = 1;
      await navigateNote(noteIndex, navigation[0].direction, first => {
        const directions = [first];
        for (; count < navigation.length; count++) {
          const next = navigation[count].direction;
          if (next === "lastYear") {
            break;
          }
          directions.push(next);
        }
        return directions;
      });
      for (const request of navigation.splice(0, count)) {
        request.done();
      }
    }
  }

  function clearStatus() {
    if (activeNote) {
      activeNote = undefined;
      statusBar?.render(undefined, statusOptions);
    }
  }

  async function refreshEditor(editor = vscode.window.activeTextEditor) {
    const check = ++editorCheck;
    const document = editor?.document;
    if (!document || !folder || !(statusOptions.showDocumentStats || statusOptions.showGitStatus)) {
      clearStatus();
      return;
    }
    if (document !== activeNote) {
      clearStatus();
    }
    const eligible = await isMarkdownFileInDirectory(document.uri, folder.uri);
    if (check !== editorCheck) {
      return;
    }
    if (!eligible) {
      clearStatus();
      return;
    }
    if (!statusBar) {
      statusBar = new NotebookStatusBar();
      context.subscriptions.push(statusBar);
    }
    activeNote = document;
    statusBar.render(document, statusOptions);
  }

  function configureGit() {
    const selected = folder;
    if (!selected || !configManager.get("enableGit")) {
      gitCheck = undefined;
      git.configure(undefined);
      return;
    }
    const check = isExistingDirectory(selected.uri.fsPath).then(exists => {
      if (check === gitCheck) {
        git.configure(exists ? selected : undefined);
      }
    });
    gitCheck = check;
  }

  async function waitForGit() {
    let pending: Promise<void> | undefined;
    do {
      pending = gitCheck;
      await pending;
    } while (pending !== gitCheck);
  }

  function enableAutoSync(updateSetting: boolean): Promise<void> {
    if (!autoSyncSetup) {
      const stillEnabling = () => updateSetting || configManager.get("autoSync");
      autoSyncSetup = (async () => {
        await waitForGit();
        if (!stillEnabling()) {
          return;
        }
        const ready = await git.prepareAutoSync(apply =>
          configureSyncRemote(async url => stillEnabling() && await apply(url)));
        if (ready && updateSetting) {
          await configManager.update("autoSync", true, vscode.ConfigurationTarget.Workspace);
        }
      })().catch(error => {
        Logger.error("Git / Auto Sync Setup", error);
      }).finally(() => {
        autoSyncSetup = undefined;
      });
    }
    return autoSyncSetup;
  }

  async function runSync(operation: "Sync" | "Sync and Quit" | "Sync after Commit") {
    try {
      await waitForGit();
      await git.sync();
    } catch (error) {
      const detail = Logger.error(`Git / ${operation}`, error);
      if (operation === "Sync and Quit") {
        void vscode.window.showErrorMessage(`Daily Notes could not sync. VS Code will stay open. ${detail}`);
      }
      return;
    }
    if (operation === "Sync and Quit") {
      await vscode.commands.executeCommand("workbench.action.quit");
    } else if (operation === "Sync") {
      void vscode.window.showInformationMessage("Daily Notes sync complete.");
    }
  }

  function configureStatus() {
    statusOptions = {
      notebookName: configManager.get("notebookName"),
      showDocumentStats: configManager.get("showDocumentStats"),
      showGitStatus: configManager.get("showGitStatus"),
      enableGit: configManager.get("enableGit"),
      autoCommit: configManager.get("autoCommit"),
      autoSync: configManager.get("autoSync"),
    };
    if (activeNote && activeNote === vscode.window.activeTextEditor?.document &&
      (statusOptions.showDocumentStats || statusOptions.showGitStatus)) {
      statusBar?.render(activeNote, statusOptions);
      return;
    }
    return refreshEditor();
  }

  async function configureNotebook() {
    const selected = matchWorkspaceDirectory(configManager.get("notebookPath"));
    if (selected?.uri.toString() !== folder?.uri.toString()) {
      git.dispose();
      noteIndex.clear();
      clearStatus();
    }
    folder = selected;
    configureGit();
    await Promise.all([gitCheck, configureStatus()]);
  }

  function appendToTodaysNote(): Promise<void> {
    return runNoteCommand(async () => {
      const root = await getNotebookPath();
      if (!root) {
        return;
      }
      const text = (await vscode.window.showInputBox({
        title: "Append to Today's Note",
        placeHolder: "Write a quick note",
        ignoreFocusOut: true,
      }))?.trim();
      if (!text) {
        return;
      }
      const date = new Date();
      const capture = pendingCapture.then(async () => {
        const file = await getOrCreateNote(root, "day", date);
        await appendNoteText(file, text);
        vscode.window.setStatusBarMessage("Added to today's note.", 2000);
      });
      pendingCapture = capture.catch(() => {});
      await capture;
    }, "append to today's note");
  }

  const register = vscode.commands.registerCommand;
  context.subscriptions.push(
    Logger,
    git,
    { dispose() {
      editorCheck++;
      gitCheck = undefined;
      noteIndex.clear();
    } },
    vscode.workspace.onDidChangeConfiguration((event) => {
      const changed = (key: string) => event.affectsConfiguration(`dailyNotes.${key}`);
      if (event.affectsConfiguration("dailyNotes.notebookPath")) {
        void configureNotebook();
      } else {
        if (["enableGit", "autoCommit", "autoCommitInterval", "autoSync"].some(changed)) {
          configureGit();
        }
        if (["notebookName", "showDocumentStats", "showGitStatus", "enableGit", "autoCommit", "autoSync"].some(changed)) {
          void configureStatus();
        }
      }
      if ((changed("autoSync") || changed("enableGit")) && configManager.get("enableGit") && configManager.get("autoSync")) {
        void enableAutoSync(false);
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(configureNotebook),
    vscode.window.onDidChangeActiveTextEditor(refreshEditor),
    vscode.workspace.onDidChangeTextDocument((event) => {
      const { document, contentChanges } = event;
      if (
        contentChanges.length > 0 &&
        statusOptions.showDocumentStats &&
        document === activeNote && document === vscode.window.activeTextEditor?.document
      ) {
        statusBar?.scheduleEdit(event, statusOptions);
      }
    }),
    register("daily-notes.helloWorld", () => vscode.window.showInformationMessage("Hello World from Daily Notes!")),
    register("daily-notes.openTodaysDailyNote", () => openCurrentNote("day")),
    register("daily-notes.appendToTodaysNote", appendToTodaysNote),
    register("daily-notes.openThisWeeksWeeklyNote", () => openCurrentNote("week")),
    register("daily-notes.openThisMonthsMonthlyNote", () => openCurrentNote("month")),
    register("daily-notes.openThisQuartersQuarterlyNote", () => openCurrentNote("quarter")),
    register("daily-notes.openThisYearsYearlyNote", () => openCurrentNote("year")),
    register("daily-notes.previousDailyNote", () => queueNavigation("previous")),
    register("daily-notes.nextDailyNote", () => queueNavigation("next")),
    register("daily-notes.openSameDayLastYear", () => queueNavigation("lastYear")),
    register("daily-notes.setUpNotebook", setUpNotebook),
    register("daily-notes.openNoteTemplate", () => runNoteCommand(async () => {
      const root = await getNotebookPath();
      if (root) {
        await openNoteTemplate(root);
      }
    }, "open the note template")),
    register("daily-notes.insertTimestamp", insertTimestamp),
    register("daily-notes.showStatusBarActions", showStatusBarActions),
    register("daily-notes.showGitActions", showGitActions),
    register("daily-notes.toggleDocumentStats", () => toggleStatusVisibility("showDocumentStats")),
    register("daily-notes.toggleGitStatus", () => toggleStatusVisibility("showGitStatus")),
    register("daily-notes.toggleEnableGit", () => toggleSetting("enableGit")),
    register("daily-notes.commit", async () => {
      await waitForGit();
      if (configManager.get("autoSync")) {
        await runSync("Sync after Commit");
        return;
      }
      await git.commit();
    }),
    register("daily-notes.sync", () => runSync("Sync")),
    register("daily-notes.syncAndQuit", () => runSync("Sync and Quit")),
    register("daily-notes.toggleAutoCommit", () => toggleSetting("autoCommit")),
    register("daily-notes.resetAutoCommitInterval", resetAutoCommitInterval),
    register("daily-notes.toggleautoSync", () => configManager.get("autoSync")
      ? toggleSetting("autoSync")
      : enableAutoSync(true))
  );
  await configureNotebook();
}

function insertTimestamp() {
  const editor = vscode.window.activeTextEditor;

  if (editor) {
    const selection = editor.selection;
    const date = new Date();
    const timestamp = date.toLocaleString("zh-CN", {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hour12: false,
    });

    editor.edit((editBuilder) => {
      editBuilder.insert(selection.start, timestamp);
    });
  }
}

async function getNotebookPath(): Promise<string | undefined> {
  const configured = await findWorkspaceDirectory(configManager.get("notebookPath"));
  if (configured) {
    return configured.uri.fsPath;
  }
  return setUpNotebook();
}

async function openCurrentNote(period: NotePeriod) {
  const date = new Date();
  await runNoteCommand(async () => {
    const notebookPath = await getNotebookPath();
    if (notebookPath) {
      await showNote(await getOrCreateNote(notebookPath, period, date));
    }
  });
}

function getOrCreateNote(root: string, period: NotePeriod, date: Date): Promise<vscode.Uri> {
  const { filename, variables } = getNotePeriod(period, date);
  return ensureNoteFile(root, filename, () => createNoteContent(root, period, variables));
}

async function navigateNote(
  index: NoteIndex, direction: NoteDirection, takeDirections: (first: AdjacentDirection) => readonly AdjacentDirection[],
) {
  await runNoteCommand(async () => {
    const notebook = matchWorkspaceDirectory(configManager.get("notebookPath"));
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const inPreview = isMarkdownPreview(tab);
    // The built-in preview tab does not expose its source URI through the tab API.
    const editor = inPreview ? await showMarkdownSource(tab) : vscode.window.activeTextEditor;
    const document = editor?.document;
    const fileName = document && path.basename(document.uri.fsPath);
    const period = fileName && notePeriodFromFilename(fileName);
    if (!notebook || !document || !fileName || !period || (direction === "lastYear" && period !== "day") ||
        path.relative(notebook.uri.fsPath, path.dirname(document.uri.fsPath)) !== "" ||
        !(await isMarkdownFileInDirectory(document.uri, notebook.uri))) {
      if (inPreview && document) {
        await showMarkdownPreview(document.uri, editor?.viewColumn);
      }
      void vscode.window.showInformationMessage(direction === "lastYear"
        ? "Open a daily note in the notebook folder first."
        : "Open a dated note in the notebook folder first.");
      return;
    }
    let target: vscode.Uri | undefined;
    if (direction === "lastYear") {
      const date = fileName.slice(0, -3);
      const year = Number(date.slice(0, 4)) - 1;
      const lastYear = String(year).padStart(4, "0") + date.slice(4) + ".md";
      if (notePeriodFromFilename(lastYear, "day")) {
        const candidate = vscode.Uri.joinPath(notebook.uri, lastYear);
        if (await isMarkdownFileInDirectory(candidate, notebook.uri) &&
            (await fs.promises.stat(candidate.fsPath)).isFile()) {
          target = candidate;
        }
      }
    } else {
      const adjacent = await index.findAdjacent(notebook.uri.fsPath, fileName, period, () =>
        editor === vscode.window.activeTextEditor ? takeDirections(direction) : [direction]);
      if (adjacent) {
        target = vscode.Uri.joinPath(notebook.uri, adjacent);
      }
    }

    if (editor !== vscode.window.activeTextEditor) {
      return;
    }
    if (inPreview) {
      await showMarkdownPreview(target ?? document.uri, editor?.viewColumn);
    } else if (target && target.fsPath !== document.uri.fsPath) {
      await showNote(target);
    }
    if (!target) {
      const message = direction === "lastYear"
        ? "There is no daily note for the same date last year."
        : `There is no ${direction} note for this period type.`;
      void vscode.window.showInformationMessage(message);
    }
  }, "navigate to the note");
}

function isMarkdownPreview(tab: vscode.Tab | undefined): boolean {
  const input = tab?.input;
  return input instanceof vscode.TabInputWebview &&
    (input.viewType === "markdown.preview" || input.viewType === "mainThreadWebview-markdown.preview");
}

async function showMarkdownSource(tab: vscode.Tab | undefined): Promise<vscode.TextEditor | undefined> {
  let editor = await vscode.commands.executeCommand<vscode.TextEditor | undefined>("markdown.showSource");
  // The Markdown extension can receive the preview activation after the tab API does.
  for (const delay of [8, 24]) {
    if (editor) {
      break;
    }
    await new Promise<void>(resolve => setTimeout(resolve, delay));
    if (tab !== vscode.window.tabGroups.activeTabGroup.activeTab) {
      break;
    }
    editor = await vscode.commands.executeCommand<vscode.TextEditor | undefined>("markdown.showSource");
  }
  return editor;
}

async function showMarkdownPreview(uri: vscode.Uri, column = vscode.ViewColumn.One): Promise<void> {
  await vscode.commands.executeCommand("markdown.showPreview", uri);
  const filename = path.basename(uri.fsPath);
  const active = () => {
    const group = vscode.window.tabGroups.activeTabGroup;
    const tab = group.activeTab;
    return group.viewColumn === column && !vscode.window.activeTextEditor &&
      isMarkdownPreview(tab) && tab?.label.includes(filename);
  };
  if (!active()) {
    // The workbench can activate a reused preview before it shows the requested note.
    await new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timeout);
        events.dispose();
        resolve();
      };
      const check = () => {
        if (active()) {
          finish();
        }
      };
      const events = vscode.Disposable.from(
        vscode.window.tabGroups.onDidChangeTabs(check),
        vscode.window.tabGroups.onDidChangeTabGroups(check),
        vscode.window.onDidChangeActiveTextEditor(check),
      );
      const timeout = setTimeout(finish, 1000);
      check();
    });
  }
}

async function showNote(file: vscode.Uri) {
  const document = await vscode.workspace.openTextDocument(file);
  await vscode.window.showTextDocument(document);
}

async function runNoteCommand(action: () => Promise<void>, operation = "open the note") {
  try {
    await action();
  } catch (error) {
    const detail = Logger.error(`Notes / ${operation.charAt(0).toUpperCase()}${operation.slice(1)}`, error);
    void vscode.window.showErrorMessage(`Could not ${operation}. ${detail}`);
  }
}

async function showStatusBarActions() {
  const actions = [
    { label: "Document Stats", key: "showDocumentStats", command: "daily-notes.toggleDocumentStats" },
    { label: "Git Status", key: "showGitStatus", command: "daily-notes.toggleGitStatus" },
    { label: "Auto Commit", key: "autoCommit", command: "daily-notes.toggleAutoCommit" },
    { label: "Auto Sync", key: "autoSync", command: "daily-notes.toggleautoSync" },
  ] as const;
  const choice = await vscode.window.showQuickPick(
    actions.map(action => ({
      ...action,
      description: configManager.get(action.key) ? "On" : "Off",
    })),
    { placeHolder: "Choose a Daily Notes setting to toggle" }
  );
  if (choice) {
    await vscode.commands.executeCommand(choice.command);
  }
}

async function showGitActions() {
  const choice = await vscode.window.showQuickPick([
    {
      label: "Commit",
      description: configManager.get("autoSync") ? "Also syncs with the remote" : "Commit locally",
      command: "daily-notes.commit",
    },
    { label: "Sync", command: "daily-notes.sync" },
  ], { placeHolder: "Choose a Daily Notes Git action" });
  if (choice) {
    await vscode.commands.executeCommand(choice.command);
  }
}

function toggleStatusVisibility(key: "showDocumentStats" | "showGitStatus") {
  const target = vscode.workspace.workspaceFolders?.length || vscode.workspace.workspaceFile
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
  return configManager.update(key, !configManager.get(key), target);
}

function toggleSetting(key: "enableGit" | "autoCommit" | "autoSync") {
  return configManager.update(key, !configManager.get(key), vscode.ConfigurationTarget.Workspace);
}

async function resetAutoCommitInterval() {
  const current = normalizeCommitInterval(configManager.get("autoCommitInterval"));
  const interval = await vscode.window.showInputBox({
    prompt: "Minutes between automatic commits",
    value: String(current),
    validateInput: (text) => {
      const minutes = Number(text);
      return isValidCommitInterval(minutes)
        ? undefined : "Enter a whole number between 3 and 600.";
    },
  });
  if (interval !== undefined) {
    await configManager.update("autoCommitInterval", Number(interval), vscode.ConfigurationTarget.Workspace);
  }
}
