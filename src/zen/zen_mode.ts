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
      register("daily-notes.toggleZenMode", () => this.run(() => this.active ? this.exit() : this.enter())),
      register("daily-notes.exitZenMode", () => this.run(() => this.exit())),
      register("daily-notes.toggleZenBlur", () => this.run(() => this.toggleBlur())),
      vscode.window.onDidChangeTextEditorOptions(({ textEditor, options }) => {
        // VS Code restores the configured line numbers when leaving Zen from the View menu.
        // Neovim also synchronizes line numbers when changing buffers or modes.
        if (this.active && !vscode.extensions.getExtension("asvetliakov.vscode-neovim")?.isActive &&
            textEditor === vscode.window.activeTextEditor &&
            options.lineNumbers !== vscode.TextEditorLineNumbersStyle.Off) {
          void this.run(() => this.exit());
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
    await this.settings.restore();
    await execute("workbench.action.exitZenMode");
    try {
      await this.settings.apply(() => this.git.waitForPendingOperations());
      await execute("workbench.action.toggleZenMode");
      this.active = true;
      await execute("setContext", "dailyNotes.zenMode", true);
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
