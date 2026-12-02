import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import { isMarkdownFileInDirectory } from "../utils/filesystem";

export async function ensureNoteFile(root: string, filename: string, createContent: () => Promise<string>): Promise<vscode.Uri> {
  const file = vscode.Uri.file(join(root, filename));
  try {
    await stat(file.fsPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    try {
      await writeFile(file.fsPath, await createContent(), { flag: "wx" });
    } catch (writeError) {
      if ((writeError as NodeJS.ErrnoException).code !== "EEXIST") {
        throw writeError;
      }
    }
  }
  if (!(await isMarkdownFileInDirectory(file, vscode.Uri.file(root)))) {
    throw new Error("The daily note must resolve to a file inside the notebook.");
  }
  return file;
}

export async function appendNoteText(uri: vscode.Uri, text: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const last = document.lineAt(document.lineCount - 1);
  const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  let separator = "";
  if (!last.isEmptyOrWhitespace) {
    separator = eol + eol;
  } else if (last.text.length > 0 || (last.lineNumber > 0 && !document.lineAt(last.lineNumber - 1).isEmptyOrWhitespace)) {
    separator = eol;
  }

  const wasDirty = document.isDirty;
  const edit = new vscode.WorkspaceEdit();
  // Keep the version check when VS Code prepares an edit for the active editor.
  edit.insert(document.uri, last.range.end, separator + text + eol, {
    label: "Append to Today's Note",
    needsConfirmation: false,
  });
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error("VS Code could not apply the edit to the note.");
  }
  if (!wasDirty && !(await document.save())) {
    throw new Error("The entry is in the editor buffer, but VS Code could not save the note.");
  }
}
