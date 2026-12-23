import { isDeepStrictEqual } from "node:util";
import * as vscode from "vscode";
import type { ParseError } from "jsonc-parser";

const overrides = {
  "zenMode.showTabs": "none",
  "window.commandCenter": false,
  // Empty titles fall back to the application name.
  "window.title": "\u200b",
  "chat.titleBar.openInAgentsWindow.enabled": false,
  "chat.titleBar.signIn.enabled": false,
  "workbench.notifications.showInTitleBar": false,
  "workbench.layoutControl.enabled": false,
  "workbench.editor.editorActionsLocation": "hidden",
  "breadcrumbs.enabled": false,
  "editor.lineNumbers": "off",
  "editor.scrollbar.horizontal": "hidden",
  "editor.scrollbar.vertical": "hidden",
  "editor.scrollbar.verticalScrollbarSize": 0,
  "editor.scrollbar.horizontalScrollbarSize": 0,
} as const;

interface Change {
  key: keyof typeof overrides;
  previous?: unknown;
  applied: unknown;
  markdown: boolean;
}

interface Snapshot {
  changes: Change[];
  createdFile?: string;
}

const journal = "zen.workspaceOverrides";

function settingsFile() {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  return vscode.workspace.workspaceFile ?? (root && vscode.Uri.joinPath(root, ".vscode", "settings.json"));
}

async function readSettings(file: vscode.Uri): Promise<string | undefined> {
  if (vscode.workspace.textDocuments.some(doc => doc.uri.toString() === file.toString() && doc.isDirty)) {
    throw new Error("Save your workspace settings before toggling Zen Mode+.");
  }
  try {
    return Buffer.from(await vscode.workspace.fs.readFile(file)).toString("utf8");
  } catch (error) {
    if (error instanceof vscode.FileSystemError && error.code === "FileNotFound") {
      return undefined;
    }
    throw error;
  }
}

function editSettings(source: string, changes: Change[], restoring: boolean): string {
  const { applyEdits, findNodeAtLocation, getNodeValue, modify, parseTree } =
    require("jsonc-parser") as typeof import("jsonc-parser");
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  let text = source.slice(bom.length);
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: true, allowEmptyContent: true });
  const path = vscode.workspace.workspaceFile ? ["settings"] : [];
  const settings = root && findNodeAtLocation(root, path);
  if (errors.length || (root && root.type !== "object") || (settings && settings.type !== "object")) {
    throw new Error("Fix the workspace settings JSON before toggling Zen Mode+.");
  }
  const formattingOptions = { insertSpaces: true, tabSize: 2, eol: text.includes("\r\n") ? "\r\n" : "\n" };
  for (const change of changes) {
    const key = change.markdown ? [...path, "[markdown]", change.key] : [...path, change.key];
    const node = root && findNodeAtLocation(root, key);
    const value = node && getNodeValue(node);
    if (!isDeepStrictEqual(value, restoring ? change.applied : change.previous)) {
      if (restoring) {
        continue;
      }
      throw new Error("Workspace settings changed. Retry Toggle Zen Mode+.");
    }
    const next = restoring ? change.previous : change.applied;
    text = applyEdits(text, modify(text, key, next, { formattingOptions }));
  }
  return bom + text;
}

function config(markdown: boolean) {
  return vscode.workspace.getConfiguration(undefined, markdown ? { languageId: "markdown" } : null);
}

// VS Code reloads workspace settings asynchronously after one file change.
async function waitForSettings(changes: Change[], restoring: boolean): Promise<void> {
  function ready() {
    const base = config(false);
    const markdown = config(true);
    return changes.every(change => {
      const values = (change.markdown ? markdown : base).inspect(change.key);
      const value = change.markdown ? values?.workspaceLanguageValue : values?.workspaceValue;
      return restoring ? !isDeepStrictEqual(value, change.applied) : isDeepStrictEqual(value, change.applied);
    });
  }

  if (ready()) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const listener = vscode.workspace.onDidChangeConfiguration(() => {
      if (ready()) {
        listener.dispose();
        clearTimeout(timer);
        resolve();
      }
    });
    const timer = setTimeout(() => {
      listener.dispose();
      reject(new Error("VS Code did not reload the workspace settings."));
    }, 2500);
  });
}

export class ZenSettings {
  private saved?: { original?: string; modified: string };

  constructor(private readonly state: vscode.Memento) {}

  get pending(): boolean {
    return this.state.get(journal) !== undefined;
  }

  get file(): string | undefined {
    return this.pending ? settingsFile()?.fsPath : undefined;
  }

  async apply(waitForGit: () => Promise<void>): Promise<void> {
    const file = settingsFile();
    if (!file) {
      throw new Error("Open a folder first. Zen Mode+ only changes workspace settings.");
    }
    const changes: Change[] = [];
    const base = config(false);
    const markdown = config(true);
    const titleHidden = base.get("window.customTitleBarVisibility") === "never";
    for (const key of Object.keys(overrides) as Change["key"][]) {
      const applied = overrides[key];
      const values = base.inspect(key);
      if (!values || values.defaultValue === undefined) {
        continue;
      }
      if (key === "editor.lineNumbers" && !base.get("zenMode.hideLineNumbers")) {
        continue;
      }
      // Restoring these controls can make VS Code enable the title bar globally.
      if (titleHidden && (key === "window.commandCenter" || key === "workbench.layoutControl.enabled" ||
          key === "workbench.editor.editorActionsLocation")) {
        continue;
      }
      if (!isDeepStrictEqual(base.get(key), applied)) {
        changes.push({ key, previous: values.workspaceValue, applied, markdown: false });
      }
      if (key.startsWith("editor.")) {
        const scoped = markdown.inspect(key);
        const languageValue = scoped?.workspaceLanguageValue ?? scoped?.globalLanguageValue ?? scoped?.defaultLanguageValue;
        if (languageValue !== undefined && !isDeepStrictEqual(languageValue, applied)) {
          changes.push({ key, previous: scoped?.workspaceLanguageValue, applied, markdown: true });
        }
      }
    }

    if (!changes.length) {
      return;
    }
    const original = await readSettings(file);
    const modified = editSettings(original ?? "{}", changes, false);
    const createdFile = original === undefined ? file.toString() : undefined;
    await this.state.update(journal, { changes, createdFile } satisfies Snapshot);
    await waitForGit();
    if (await readSettings(file) !== original) {
      await this.state.update(journal, undefined);
      throw new Error("Workspace settings changed. Retry Toggle Zen Mode+.");
    }
    if (createdFile) {
      await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(file, ".."));
    }
    this.saved = { original, modified };
    await vscode.workspace.fs.writeFile(file, Buffer.from(modified));
  }

  async whenApplied(): Promise<void> {
    const snapshot = this.state.get<Snapshot>(journal);
    if (snapshot) {
      await waitForSettings(snapshot.changes, false);
    }
  }

  async restore(): Promise<void> {
    const snapshot = this.state.get<Snapshot>(journal);
    const file = settingsFile();
    if (!snapshot || !file) {
      return;
    }
    const current = await readSettings(file);
    if (current !== undefined) {
      // Restore byte-for-byte when possible. Otherwise keep edits made during Zen.
      const restored = this.saved?.modified === current ? this.saved.original :
        editSettings(current, snapshot.changes, true);
      if (snapshot.createdFile === file.toString() &&
          (restored === undefined || /^\s*\{\s*(?:"\[markdown\]"\s*:\s*\{\s*\}\s*)?\}\s*$/.test(restored))) {
        await vscode.workspace.fs.delete(file);
      } else if (restored !== undefined && restored !== current) {
        await vscode.workspace.fs.writeFile(file, Buffer.from(restored));
      }
      await waitForSettings(snapshot.changes, true);
    }
    this.saved = undefined;
    await this.state.update(journal, undefined);
  }
}
