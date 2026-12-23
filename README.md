<h1 align="center">
  <img src="./icon.png" alt="" width="256" height="256"><br>
  Daily Notes
</h1>

Open today's Markdown note in VS Code with a single command. Run it again later to pick up where you left off. Each note is a regular file in the folder you choose.

## Features

| Feature | What it does |
| --- | --- |
| Daily notes | Open today's `YYYY-MM-DD.md`. A new note starts with the date and weekday as its heading. |
| Quick capture | Add a line to today's note from the Command Palette while staying in your current editor. |
| Timestamps | Insert the current local date and time at the cursor. |
| Zen Mode+ | Write in the native editor with hidden scrollbars and support for VSCode Neovim. |
| Writing statistics | See the word count and detected language in the status bar as you type. |
| Git history | Commit notebook changes manually or on a schedule you choose. |
| Remote sync | Sync the current branch with its configured upstream on demand or after a commit. |

## Write your first note

1. Open a folder in VS Code so Daily Notes can save its workspace settings. With the extension loaded, open the Command Palette and run **Daily Notes: Open Today's Daily Note**. To load it from source, follow [Local development](#local-development).
2. On first use, choose **Create** to make a notebook folder or **Update** to select an existing folder. Choose **Current** to use that folder in the current workspace.
3. Start writing. For example, on November 22, 2026, the command opens `2026-11-22.md` in the notebook folder. A new note starts with the heading `# 2026-11-22 Sun`.

The Command Palette also offers **Open This Week's Weekly Note**, **Open This Month's Monthly Note**, **Open This Quarter's Quarterly Note**, and **Open This Year's Yearly Note** under **Daily Notes**. Each command opens the corresponding file in the notebook root and creates it if missing.

| Period | Example filename |
| --- | --- |
| Week | `2026-11-23.W48.md` |
| Month | `2026-11-01.month.md` |
| Quarter | `2026-10-01.quarter.md` |
| Year | `2026-01-01.year.md` |

The filename starts with the local calendar date on which the period begins. Weekly notes start on Monday and use the two-digit ISO week number. A new weekly note's heading shows the full Monday–Sunday date range.

Use **Daily Notes: Insert Timestamp** to mark an entry.

Use **Daily Notes: Append to Today's Note** to capture a line of text. Type or dictate into the input box and press **Enter**. Daily Notes creates today's note from its template when needed. A blank line separates the new entry from any existing text. If today's note already has unsaved edits, the entry stays in that buffer until the note is saved.

From a dated note in the notebook root, use **Daily Notes: Open Previous Note** or **Daily Notes: Open Next Note** to jump between existing notes of the same period. Both commands skip missing notes and preserve Markdown preview. Use **Daily Notes: Open Same Day Last Year** to open the existing daily note for the same month and day in the previous year.

If setup prompts again, open the notebook folder itself in VS Code and set `dailyNotes.notebookPath` to `.` in **Workspace Settings**. Setup also saves `.` when the notebook is the only workspace folder, so the configuration can travel with it across machines. In a multi-root workspace, enter the absolute path of the notebook's workspace folder.

## Zen Mode+

Open a folder and run **Daily Notes: Toggle Zen Mode+** from the Command Palette. The native editor stays in the current window, with sidebars, tabs, the status bar, line numbers, minimap, and scrollbars hidden. Long notes wrap and scroll inside the same window. Use your keyboard, mouse wheel, or trackpad to move through the text.

| Action | How |
| --- | --- |
| Open the Command Palette | Press **Cmd+Shift+P** on macOS or **Ctrl+Shift+P** on Windows and Linux. |
| Toggle the integrated terminal | Press **Ctrl+backtick**. VS Code opens the panel maximized where its alignment supports it. This also affects other panel views while Zen Mode+ is active. |
| Enter or leave full screen | Press **Ctrl+Cmd+F** on macOS or **F11** on Windows and Linux. Zen Mode+ stays active. The operating system and VS Code control window buttons and corners. |
| Exit and restore the workspace | Run **Daily Notes: Exit Zen Mode+**. Without VSCode Neovim you can also press **Esc** twice. |

Zen Mode+ keeps the original text editor, cursor, undo history, and save commands. With VSCode Neovim, **Esc** remains available to leave Insert mode. You can assign a preferred shortcut to `daily-notes.exitZenMode`.

Zen Mode+ uses your editor theme's background. The [experimental Code - OSS patch](code-oss/README.md) is optional. Standard VS Code hides the experimental blur command.

Zen Mode+ temporarily writes workspace settings. Daily Notes excludes the affected settings file from its own Git commits while the mode is active. Use the Daily Notes exit command to restore those settings, especially if you normally hide line numbers. VS Code's own Zen toggle can leave temporary settings in place. Daily Notes preserves settings you changed during the session and retries interrupted restoration on the next activation in the same workspace.

## Note templates

Run **Daily Notes: Open Note Template** and choose a period. The first time you choose a period, Daily Notes creates a Markdown template with the default heading and adds only that period to `dailyNotes.templates` in Workspace Settings. Run the command again to open the template for editing.

For example, choosing **Day** creates `templates/day.md` and adds this setting:

```json
{
  "dailyNotes.templates": {
    "day": "templates/day.md"
  }
}
```

Template paths are relative to the notebook root. There is one template per period, and periods without a configured template use their default heading. Changes to a template apply when creating a note.

Invalid template paths and unknown placeholders prevent note creation. See the **Daily Notes** channel in the VS Code **Output** panel for details.

| Placeholder | Meaning |
| --- | --- |
| `{date:full}`, `{date:end}` | First and last dates of the period, such as `2026-11-23` and `2026-11-29` for a weekly note |
| `{date:month}`, `{date:quarter}`, `{date:year}` | Calendar formats for the first date, such as `2026-11`, `2026 Q4`, and `2026` |
| `{date:weekday}` | Short weekday of the first date, such as `Mon` |
| `{week:iso}`, `{week:number}` | ISO week of the first date, such as `W48` or `48` |
| `{month:number}`, `{quarter:label}` | Month number or quarter label, such as `11` or `Q4` |

Earlier placeholders such as `{date}`, `{week}`, and `{year}` still work. The generated yearly template uses `# {date:year}`.

## Status bar

The Daily Notes status bar appears only for Markdown (`.md`) files in the configured notebook folder or its subfolders. It shows **Document Stats** followed by **Git Status** as adjacent entries. If you set `dailyNotes.notebookName`, the name appears at the start of the first visible entry.

1. **Document Stats** shows the word count and detected language, for example `Words: 42 · Language: zh`. Each Han ideograph counts as one, including in mixed text. English uses word boundaries, so `Meeting notes: 讨论` counts as four and `don't` counts as one. Standalone numbers and HTML tags are excluded. Language detection runs locally on a sample of the note and shows `und` when there is too little evidence.
2. **Git Status** shows `Git: Off` when Git integration is disabled. Enabling Git expands it to show both automation settings, for example `Git: On · Auto Commit: On · Auto Sync: Off`.

Run **Daily Notes: Toggle Document Stats Visibility** or **Daily Notes: Toggle Git Status Visibility** in the Command Palette to show or hide either component. Each command saves its setting in the current workspace, or in User Settings if the window has no workspace. Git operations continue according to your Git settings when the indicator is hidden. Hiding both components hides the entire entry.

Only the active Markdown note is analyzed. Hiding Document Stats stops both counting and language detection. Showing it again reuses the saved result if the document is unchanged. Large documents show `…` while the initial count runs in short, interruptible steps. Ordinary edits update the affected lines, and consecutive keystrokes share a status bar refresh.

On VS Code 1.90, a newly opened file must fit within 52,428,800 UTF-16 code units for VS Code to expose its text to extensions. An ordinary Han character uses one unit and a supplementary character such as `𠮷` uses two. This limit applies to each file individually. [VS Code text model](https://github.com/microsoft/vscode/blob/1.90.0/src/vs/editor/common/model/textModel.ts)

Click **Document Stats** or **Git: Off** to open the Daily Notes settings menu. When Git is enabled, click **Git Status** for **Commit** and **Sync**.

## Optional Git sync

Use an existing Git repository or initialize one in the notebook folder. Enable `dailyNotes.enableGit` in Workspace Settings to use Git integration. Configure automatic commits and sync independently. Disabling Git pauses both and preserves their settings. Switching notebooks in the same window also switches the repository used by these commands.

- **Daily Notes: Commit** saves open, modified documents under the notebook folder and commits changes within it, including new and deleted files. Files already staged elsewhere in the same repository stay staged.
- **Daily Notes: Sync** first commits notebook changes locally, then fetches the checked-out branch's upstream (for example, `origin/main`). It fast-forwards a branch that is behind or pushes one that is ahead. If both sides have new commits, it stops so you can reconcile them in Git. Sync applies to the whole branch, including any earlier local commits. Use `git branch -vv` to see which upstream your branch tracks.
- **Daily Notes: Sync and Quit** runs the same sync immediately and quits VS Code after it succeeds. A sync failure keeps VS Code open and shows the reason. Other sync failures are recorded in **Output → Daily Notes**.
- Use **Daily Notes: Toggle Auto Commit** to switch between manual and scheduled commits. **Daily Notes: Toggle Auto Sync** checks for a configured Git remote when you turn it on. If your repository has no remote, enter the address of an existing Git repository and press **Enter** or click **OK**. The input stays open while Git adds `origin` and configures the upstream locally. Cancel before submitting to keep Auto Sync off. For a repository with a remote, sync uses the current branch's configured upstream.

## Settings

Open VS Code Settings and search for `dailyNotes`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `dailyNotes.notebookPath` | `""` | `.` for the root of a single-folder workspace, or the absolute path of an open workspace folder. |
| `dailyNotes.notebookName` | `""` | Optional name shown at the start of the notebook's status bar entry. |
| `dailyNotes.showDocumentStats` | `true` | Show document stats for Markdown notes. |
| `dailyNotes.showGitStatus` | `true` | Show the Git status item for Markdown notes. |
| `dailyNotes.enableGit` | `false` | Enable Git integration for the notebook. |
| `dailyNotes.autoCommit` | `false` | Schedule local commits. |
| `dailyNotes.autoCommitInterval` | `10` | Minutes between automatic commits. The interval command accepts 3–600. Existing 2-minute settings run at 3 minutes. |
| `dailyNotes.commitMessage` | `Auto commited by Daily Notes` | Prefix for commit messages. The extension appends a timestamp. |
| `dailyNotes.autoSync` | `false` | Sync with the remote after a commit. |

## Local development

1. Start with desktop VS Code (1.90 or later in the 1.x series), Node.js 24 with npm, and Git. Clone the repository and install its dependencies.

   ```sh
   git clone https://github.com/tianshihao/daily-notes.git
   cd daily-notes
   npm ci
   ```

2. Open the cloned folder in VS Code. In Extensions, search for `@recommended` and enable **esbuild Problem Matchers**. The default debug task uses it to detect when the bundle is ready. The [workspace recommendations](.vscode/extensions.json) also include editor, Git, and appearance tools.
3. In **Run and Debug**, select **Run Extension** and press **F5**. Keep the source window open. A second window titled **Extension Development Host** loads your local build.
4. Open a folder for test notes in the **development host**. In the **source window**, set a breakpoint on the first statement in `openCurrentNote()` in [src/extension.ts](src/extension.ts). Run **Daily Notes: Open Today's Daily Note** in the development host. The debugger pauses in the source window. Press **F5** to continue.
5. Edit and save a TypeScript file. The watch tasks rebuild it. Run **Developer: Reload Window** in the development host and invoke the command again to try the change.

The extension code lives in `src/` and its test suites and fixtures live in `test/`. Run `npm run compile` for type checking, linting, and bundling. Run `npm test` to compile and execute the extension tests. On first use the runner downloads VS Code 1.90.0, the oldest version this extension supports.

After staging a change, run `npm exec -- cz` to create a commit. The `npm ci` step installs Commitizen and the repository's emoji adapter.

## Publishing

Update the changelog and run `npm version patch --no-git-tag-version` to update both version files. Use Commitizen to commit `CHANGELOG.md`, `package.json`, and `package-lock.json` together. Tag that commit with the version from `package.json` (for example, `0.0.12`) and push the branch and tag.

The [Marketplace workflow](.github/workflows/publish.yml) tests the tagged source, saves the VSIX as a workflow artifact, and publishes that file through Marketplace Trusted Publishing, and attaches the same VSIX to the GitHub Release. To publish an existing tag, open the workflow in GitHub Actions, select **Run workflow** on `master`, and enter the version tag.

The [Marketplace publisher](https://marketplace.visualstudio.com/manage/publishers/tianshihao) needs a Trusted Publishing policy for owner `tianshihao`, repository `daily-notes`, and workflow `publish.yml`. Leave the environment field empty.

See the [roadmap](ROADMAP.md) for planned features or [open an issue](https://github.com/tianshihao/daily-notes/issues) to report a problem.
