import * as vscode from "vscode";
import { ZenSettings } from "./zen_settings";
import { Logger } from "../utils/logger";
import type { GitService } from "../git_service/git_service";

const execute = vscode.commands.executeCommand;
const toggleBlur = "workbench.action.toggleZenEditorBlur";

export class ZenMode {
  private readonly settings: ZenSettings;
  private active = false;
  private queue = Promise.resolve();

  constructor(context: vscode.ExtensionContext, private readonly git: GitService) {
    this.settings = new ZenSettings(context.workspaceState);
    void vscode.commands.getCommands(true)
      .then(commands => execute("setContext", "dailyNotes.zenBlurAvailable", commands.includes(toggleBlur)))
      .then(undefined, error => Logger.error("Zen command availability", error));
    const register = vscode.commands.registerCommand;
    context.subscriptions.push(
      register("daily-notes.toggleZenMode", () => this.run(() =>
        this.active || this.settings.pending ? this.exit() : this.enter()
      )),
      register("daily-notes.toggleZenBlur", () => this.run(() => this.toggleBlur())),
      vscode.window.onDidChangeTextEditorOptions(({ textEditor, options }) => {
        // Modal editors can change line numbers when switching modes.
        if (this.active && textEditor === vscode.window.activeTextEditor &&
            options.lineNumbers !== vscode.TextEditorLineNumbersStyle.Off &&
            vscode.workspace.getConfiguration("zenMode").get("hideLineNumbers")) {
          textEditor.options = { lineNumbers: vscode.TextEditorLineNumbersStyle.Off };
        }
      }),
    );
  }

  get settingsFile(): string | undefined {
    return this.settings.file;
  }

  restore(): Promise<void> {
    return this.run(() => this.exit());
  }

  private async toggleBlur(): Promise<void> {
    if (!this.active || vscode.window.activeTextEditor?.document.languageId !== "markdown") {
      return;
    }
    if (!(await vscode.commands.getCommands(true)).includes(toggleBlur)) {
      void vscode.window.showInformationMessage(
        "Native Zen Blur requires the Daily Notes build of Code - OSS. Your note stays in the native editor."
      );
      return;
    }
    const result = await execute<string>(toggleBlur);
    if (result === "unsupported") {
      void vscode.window.showInformationMessage(
        "Desktop blur requires macOS or Windows 11 build 22621 or later. The editor will stay opaque."
      );
    } else if (result === "unavailable") {
      void vscode.window.showInformationMessage(
        "Zen Blur needs Modern UI and Frosted Glass with GPU compositing, transparency, a standard theme and the default text renderer."
      );
    }
  }

  private run(action: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(action).catch(error => {
      const detail = Logger.error("Zen Mode+", error);
      void vscode.window.showErrorMessage(`Daily Notes Zen Mode+ — ${detail}`);
    });
    return this.queue;
  }

  private async enter(): Promise<void> {
    try {
      await this.settings.apply(() => this.git.waitForPendingOperations());
      // Start the native transition while VS Code reloads the visual settings.
      await execute("workbench.action.exitZenMode");
      await execute("workbench.action.toggleZenMode");
      this.active = true;
      await execute("setContext", "dailyNotes.zenMode", true);
      await this.settings.whenApplied();
    } catch (error) {
      await this.exit();
      throw error;
    }
  }

  private async exit(): Promise<void> {
    if (!this.active && !this.settings.pending) {
      return;
    }
    this.active = false;
    try {
      await execute("setContext", "dailyNotes.zenMode", false);
      await execute("workbench.action.exitZenMode");
    } finally {
      await this.settings.restore();
    }
  }
}
