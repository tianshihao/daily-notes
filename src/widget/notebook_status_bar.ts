import * as vscode from "vscode";
import type { IConfigurationKeyTypeMap } from "../config_manager/model";
import { DocumentAnalyzer } from "../document_analysis/document_analyzer";
import { Logger } from "../utils/logger";

export type NotebookStatusOptions = Pick<IConfigurationKeyTypeMap,
  "notebookName" | "showDocumentStats" | "showGitStatus" | "enableGit" | "autoCommit" | "autoSync"
>;

type Analyzer = Pick<DocumentAnalyzer, "prepare" | "analyze" | "recordChanges">;

class DocumentStats {
  private pending?: {
    document: vscode.TextDocument;
    version: number;
    controller: AbortController;
    refreshLanguage: boolean;
    update: (text: string) => void;
  };

  constructor(private analyzer?: Analyzer) { }

  cancel(): void {
    this.pending?.controller.abort();
    this.pending = undefined;
  }

  recordChanges(event: vscode.TextDocumentChangeEvent): void {
    this.cancel();
    this.analyzer?.recordChanges(event);
  }

  text(
    document: vscode.TextDocument,
    refreshLanguage: boolean,
    update: (text: string) => void,
  ): string {
    const pendingText = "Words: … · Language: …";
    if (this.pending?.document === document && this.pending.version === document.version) {
      this.pending.update = update;
      this.pending.refreshLanguage = refreshLanguage;
      return pendingText;
    }
    this.cancel();
    const analyzer = this.analyzer ??= new DocumentAnalyzer();
    const controller = new AbortController();
    const work = analyzer.prepare(document, controller.signal);
    function result(refreshLanguage: boolean): string {
      const { wordCount, language } = analyzer.analyze(document, refreshLanguage);
      return `Words: ${wordCount} · Language: ${language}`;
    }
    if (!work) {
      return result(refreshLanguage);
    }
    const task = { document, version: document.version, controller, refreshLanguage, update };
    this.pending = task;
    void work.then(() => {
      if (this.pending !== task) {
        return;
      }
      const text = document.version === task.version ? result(task.refreshLanguage) : undefined;
      this.pending = undefined;
      if (text !== undefined) {
        task.update(text);
      }
    }).catch((error: unknown) => {
      if (this.pending === task) {
        this.pending = undefined;
        if (document.version === task.version) {
          Logger.error("Document Stats", error);
          task.update("Words: — · Language: —");
        }
      }
    });
    return pendingText;
  }
}

function gitStatusText({ enableGit, autoCommit, autoSync }: NotebookStatusOptions): string {
  if (!enableGit) {
    return "Git: Off";
  }
  return `Git: On · Auto Commit: ${autoCommit ? "On" : "Off"} · Auto Sync: ${autoSync ? "On" : "Off"}`;
}

const settingsCommand = "daily-notes.showStatusBarActions";
const settingsTooltip = "Click to change Daily Notes settings";

type CreateStatusBarItem = (
  id: string, alignment: vscode.StatusBarAlignment, priority: number
) => vscode.StatusBarItem;

interface PendingEdit {
  readonly document: vscode.TextDocument;
  options: NotebookStatusOptions;
  readonly words: ReturnType<typeof setTimeout>;
  readonly language: ReturnType<typeof setTimeout>;
}

export class NotebookStatusBar implements vscode.Disposable {
  private readonly documentStats: DocumentStats;
  private readonly statsItem: vscode.StatusBarItem;
  private readonly gitItem: vscode.StatusBarItem;
  private statsVisible = false;
  private gitVisible = false;
  private pendingEdit?: PendingEdit;

  constructor(
    createItem: CreateStatusBarItem = vscode.window.createStatusBarItem,
    analyzer?: Analyzer
  ) {
    this.documentStats = new DocumentStats(analyzer);
    // Keep both entries near their old position and order statistics first.
    this.statsItem = createItem("dailyNotes.notebookStatus", vscode.StatusBarAlignment.Left, 2 * Number.EPSILON);
    this.statsItem.name = "Daily Notes: Document Stats";
    this.statsItem.command = settingsCommand;
    this.statsItem.tooltip = settingsTooltip;
    this.gitItem = createItem("dailyNotes.gitStatus", vscode.StatusBarAlignment.Left, Number.EPSILON);
    this.gitItem.name = "Daily Notes: Git Status";
  }

  scheduleEdit(event: vscode.TextDocumentChangeEvent, options: NotebookStatusOptions): void {
    const { document } = event;
    if (!options.showDocumentStats) {
      this.render(document, options);
      return;
    }
    this.documentStats.recordChanges(event);
    this.cancelEdit();
    const edit: PendingEdit = {
      document,
      options,
      words: setTimeout(() => this.update(document, edit.options, false), 60),
      language: setTimeout(() => {
        this.pendingEdit = undefined;
        this.update(document, edit.options, true);
      }, 350),
    };
    this.pendingEdit = edit;
  }

  render(document: vscode.TextDocument | undefined, options: NotebookStatusOptions): void {
    const edit = this.pendingEdit;
    if (edit && edit.document === document && options.showDocumentStats) {
      clearTimeout(edit.words);
      edit.options = options;
    } else {
      this.cancelEdit();
    }
    this.update(document, options, this.pendingEdit === undefined);
  }

  private cancelEdit(): void {
    if (this.pendingEdit) {
      clearTimeout(this.pendingEdit.words);
      clearTimeout(this.pendingEdit.language);
      this.pendingEdit = undefined;
    }
  }

  private update(document: vscode.TextDocument | undefined, options: NotebookStatusOptions, refreshLanguage: boolean): void {
    if (!document || !options.showDocumentStats) {
      this.documentStats.cancel();
    }
    if ((!document || !options.showDocumentStats) && this.statsVisible) {
      this.statsItem.hide();
      this.statsVisible = false;
    }
    if ((!document || !options.showGitStatus) && this.gitVisible) {
      this.gitItem.hide();
      this.gitVisible = false;
    }
    if (!document) {
      return;
    }
    // Status bar text interprets icon markup, even inside user-supplied names.
    const name = options.notebookName.trim().replace(/\$\([a-z0-9-]+(?:~[a-z]+)?\)/gi, "\\$&");
    const prefix = name ? `${name}  |  ` : "";
    if (options.showDocumentStats) {
      const updateText = (text: string) => {
        const label = prefix + text;
        if (this.statsItem.text !== label) {
          this.statsItem.text = label;
        }
      };
      updateText(this.documentStats.text(document, refreshLanguage, updateText));
      if (!this.statsVisible) {
        this.statsItem.show();
        this.statsVisible = true;
      }
    }
    if (options.showGitStatus) {
      const text = (options.showDocumentStats ? "" : prefix) + gitStatusText(options);
      const command = options.enableGit ? "daily-notes.showGitActions" : settingsCommand;
      const tooltip = options.enableGit ? "Click for Daily Notes Git actions" : settingsTooltip;
      if (this.gitItem.text !== text) {
        this.gitItem.text = text;
      }
      if (this.gitItem.command !== command) {
        this.gitItem.command = command;
        this.gitItem.tooltip = tooltip;
      }
      if (!this.gitVisible) {
        this.gitItem.show();
        this.gitVisible = true;
      }
    }
  }

  dispose(): void {
    this.cancelEdit();
    this.documentStats.cancel();
    this.statsItem.dispose();
    this.gitItem.dispose();
  }
}
