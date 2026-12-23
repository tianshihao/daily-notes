import * as vscode from "vscode";
import { configManager } from "../config_manager/config_manager";
import { Logger } from "../utils/logger";
import { isInDirectory } from "../utils/filesystem";
import { getTimestamp } from "../utils/datetime";
import { AutoCommitScheduler, isValidCommitInterval, normalizeCommitInterval } from "./auto_commit";
import { GitRepository } from "./git_repository";

export type ApplySyncRemote = (url: string) => Promise<boolean>;

async function saveNotebookEditors(folder: vscode.WorkspaceFolder, signal: AbortSignal): Promise<void> {
  for (const doc of vscode.workspace.textDocuments) {
    signal.throwIfAborted();
    if (doc.isDirty && isInDirectory(doc.uri, folder.uri) && !(await doc.save())) {
      throw new Error(`Could not save ${doc.fileName}. Git operation cancelled.`);
    }
  }
}

/** Owns the Git client and timer for the notebook open in this window. */
export class GitService implements vscode.Disposable {
  private readonly scheduler = new AutoCommitScheduler();
  private session?: { folder: vscode.WorkspaceFolder; repository: GitRepository };
  private interval?: number;

  constructor(private readonly protectedSettingsFile?: () => string | undefined) {}

  configure(folder: vscode.WorkspaceFolder | undefined): void {
    if (!folder || !configManager.get("enableGit")) {
      this.dispose();
      return;
    }

    const changed = this.session?.folder.uri.toString() !== folder.uri.toString();
    if (changed) {
      this.dispose();
      const repository = new GitRepository(
        folder.uri.fsPath, (signal) => saveNotebookEditors(folder, signal), this.protectedSettingsFile
      );
      this.session = { folder, repository };
    }

    const minutes = normalizeCommitInterval(configManager.get("autoCommitInterval"));
    const interval = configManager.get("autoCommit") && isValidCommitInterval(minutes) ? minutes : undefined;
    if (interval !== this.interval) {
      this.interval = interval;
      if (interval === undefined) {
        this.scheduler.dispose();
      } else {
        this.scheduler.schedule(interval, () => this.runAutomatically());
      }
    }

    if (changed && interval !== undefined && configManager.get("autoSync")) {
      void this.runAutomatically();
    }
  }

  async commit(): Promise<void> {
    if (configManager.get("autoSync")) {
      return this.sync();
    }
    return this.requireRepository().commit(this.commitMessage());
  }

  async sync(): Promise<void> {
    return this.requireRepository().sync(this.commitMessage());
  }

  waitForPendingOperations(): Promise<void> {
    return this.session?.repository.waitForPendingOperations() ?? Promise.resolve();
  }

  async prepareAutoSync(
    configureRemote: (apply: ApplySyncRemote) => Promise<boolean>
  ): Promise<boolean> {
    const session = this.session;
    if (!session) {
      return true;
    }
    const { branch, remotes } = await session.repository.getSyncRemotes();
    if (session !== this.session) {
      return false;
    }
    if (remotes.length > 0) {
      return true;
    }
    return configureRemote(async url => {
      if (session !== this.session) {
        return false;
      }
      await session.repository.setSyncRemote("origin", url, branch);
      return session === this.session;
    });
  }

  private requireRepository(): GitRepository {
    if (!this.session) {
      throw new Error("Open a configured notebook and enable Daily Notes Git first.");
    }
    return this.session.repository;
  }

  private commitMessage(): string {
    const prefix = configManager.get("commitMessage") || "Auto commited by Daily Notes";
    return `${prefix} at ${getTimestamp()}`;
  }

  private async runAutomatically(): Promise<void> {
    const session = this.session;
    const sync = configManager.get("autoSync");
    try {
      await this.commit();
    } catch (error) {
      if (session === this.session) {
        const detail = Logger.error(sync ? "Git / Auto Sync" : "Git / Auto Commit", error);
        if (!sync) {
          void vscode.window.showErrorMessage(`Daily Notes could not automatically commit. ${detail}`);
        }
      }
    }
  }

  dispose(): void {
    this.scheduler.dispose();
    this.session?.repository.dispose();
    this.session = undefined;
    this.interval = undefined;
  }
}
