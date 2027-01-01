# Changelog

## 1.0.8 (2027-01-01)

- Fix an invalid `/.vscode` path that could block commits and syncs in Zen Mode+ on Windows.
- Keep temporary Zen Mode+ settings out of Git when the workspace file is in an ignored folder.
  Previously staged settings stay intact.

## 1.0.7 (2026-12-27)

- Fix Git commits and syncs in Zen Mode+ when Git ignores the `.vscode` directory. Temporary editor settings stay out of commits, and previously staged settings remain intact.

## 1.0.6 (2026-12-23)

- Use **Toggle Zen Mode+** to enter and exit. Pressing **Ctrl+C** or **Esc** to leave Insert mode in Vim or Neovim keeps Zen Mode+ active.
- Enter full screen by default and follow VS Code's Zen and terminal layout preferences. Hide the editor header, breadcrumbs, title text, and scrollbars while preserving Markdown wrapping and CodeLens.
- Apply temporary workspace settings in a single batch to reduce layout updates.

## 1.0.5 (2026-12-23)

- Add **Toggle Zen Mode+** for writing without visible scrollbars, tabs, or sidebars. Keep the current window size, switch full screen independently, and open the terminal in a maximized panel.
- Keep the native text editor and VSCode Neovim active throughout Zen Mode+. Use **Exit Zen Mode+** to restore your workspace settings.
- Exclude temporary Zen Mode+ settings from Daily Notes commits and syncs.

## 1.0.4 (2026-12-02)

- Use **Append to Today's Note** to capture a line from the Command Palette while staying in your current editor. Daily Notes creates today's note from its template when needed and separates the new entry from existing text with a blank line.

## 1.0.3 (2026-11-29)

- Count Chinese, English, and mixed text faster. Reuse counts from unchanged text and move exceptionally large dictionary-based counts to a background thread.
- Skip redundant status bar refreshes while editing.
- Speed up Previous Note and Next Note with a note index. Process rapid navigation in order and keep the final note in Markdown preview when starting there.
- Reduce local Git overhead when checking for notebook changes and preparing a commit.

## 1.0.2 (2026-11-29)

- Use `.` as the notebook path in a single-folder workspace so settings can travel across machines. The setup wizard saves this portable path when the notebook is the only workspace folder.
- Click the Git status entry to open a **Commit** and **Sync** menu when Git is enabled. Document statistics have a separate click target for settings.
- Find adjacent-note commands in the Command Palette as **Open Previous Note** and **Open Next Note**.

## 1.0.1 (2026-11-28)

- Reduce activation work by loading dependencies on demand and checking notebook paths asynchronously.
- Find adjacent notes in a single pass through the notebook directory.
- Refresh word counts promptly and wait for typing to pause before rechecking the note language.
- Set up a Git remote when enabling Auto Sync. The prompt stays open until Git finishes writing the configuration.
- Report routine sync failures in **Output → Daily Notes**. **Sync and Quit** also shows an error and keeps VS Code open if sync fails.
- Add Marketplace search keywords for daily notes, journaling, and Markdown.

## 1.0.0 (2026-11-28)

- Open weekly, monthly, quarterly, and yearly notes by their period start date. Weekly filenames include the ISO week number.
- Navigate between existing notes of the same period in source or Markdown preview.
- Open the existing daily note for the same date last year, including from Markdown preview.
- Create and edit a Markdown template for each note period with **Open Note Template**. Templates support date placeholders and report invalid paths or unknown placeholders in the Daily Notes output channel.
- Click the status bar to toggle display and automation settings. The Git integration switch preserves automatic commit and sync preferences.
- Require at least three minutes between automatic commits. Existing two-minute intervals run at three minutes.
- Use **Sync and Quit** to exit VS Code after a successful notebook sync.
- Save notebook settings before opening the notebook in another window, preserving existing settings and comments.

## 0.0.11 (2026-11-28)

- Add Previous Daily Note and Next Daily Note commands that skip dates with no entry.
- Keep adjacent notes in Markdown preview when navigating from the preview.

## 0.0.10 (2026-11-22)

- Show the notebook name, document statistics, and Git settings together when editing Markdown notes in the notebook. Document Stats and Git Status can each be toggled from the Command Palette.
- Count Han characters and English words in mixed-language notes. Word counts update incrementally as you edit, and language detection runs locally. Hiding Document Stats pauses analysis.
- Limit Git commits to the notebook folder and sync the current branch with its configured upstream. Sync fast-forwards or pushes when possible and reports diverging histories for manual resolution.
- Add a book icon for the extension.

## 0.0.9 (2024-07-30)

- Opening today's note now prompts for notebook setup when the configured folder is missing from the workspace.

## 0.0.8 (2024-07-17)

- Show notebook status items when editing files in the notebook folder.
- Sync on startup when Git, automatic commits, and automatic sync are all enabled.

## 0.0.7 (2024-07-05)

- Show the detected language alongside the word count in the status bar.
