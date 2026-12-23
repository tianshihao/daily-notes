import { isDeepStrictEqual } from "node:util";
import * as vscode from "vscode";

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
const workspace = vscode.ConfigurationTarget.Workspace;

function settingsFile() {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  return vscode.workspace.workspaceFile ?? (root && vscode.Uri.joinPath(root, ".vscode", "settings.json"));
}

async function isMissing(file: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(file);
    return false;
  } catch (error) {
    return error instanceof vscode.FileSystemError && error.code === "FileNotFound";
  }
}

async function removeEmptySettings(createdFile: string) {
  const file = settingsFile();
  if (!file || file.toString() !== createdFile ||
      vscode.workspace.textDocuments.some(doc => doc.uri.toString() === createdFile && doc.isDirty)) {
    return;
  }
  try {
    const contents = Buffer.from(await vscode.workspace.fs.readFile(file)).toString();
    if (/^\s*\{\s*(?:"\[markdown\]"\s*:\s*\{\s*\}\s*)?\}\s*$/.test(contents)) {
      await vscode.workspace.fs.delete(file);
    }
  } catch (error) {
    if (!(error instanceof vscode.FileSystemError && error.code === "FileNotFound")) {
      throw error;
    }
  }
}

function config(markdown: boolean) {
  return vscode.workspace.getConfiguration(undefined, markdown ? { languageId: "markdown" } : null);
}

function current(change: Change) {
  const values = config(change.markdown).inspect(change.key);
  return change.markdown ? values?.workspaceLanguageValue : values?.workspaceValue;
}

export class ZenSettings {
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

    // Record the original scope before the first write, including unset values.
    const createdFile = !vscode.workspace.workspaceFile && await isMissing(file) ? file.toString() : undefined;
    await this.state.update(journal, { changes, createdFile } satisfies Snapshot);
    await waitForGit();
    for (const change of changes) {
      if (isDeepStrictEqual(current(change), change.previous)) {
        await config(change.markdown).update(change.key, change.applied, workspace, change.markdown);
      }
    }
  }

  async restore(): Promise<void> {
    const snapshot = this.state.get<Snapshot>(journal);
    if (!snapshot) {
      return;
    }
    const errors: unknown[] = [];
    for (const change of snapshot.changes) {
      if (!isDeepStrictEqual(current(change), change.applied)) {
        continue;
      }
      try {
        await config(change.markdown).update(change.key, change.previous, workspace, change.markdown);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw errors[0];
    }
    if (snapshot.createdFile) {
      await removeEmptySettings(snapshot.createdFile);
    }
    await this.state.update(journal, undefined);
  }
}
