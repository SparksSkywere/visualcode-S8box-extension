// Adds the IDE0130 suppression to .editorconfig. Does not restart the C# server.
import * as vscode from "vscode";
import { NAMESPACE_MARKER, withNamespaceFolderSuppression } from "./lib/editorconfig";
import type { ProjectIndex } from "./projectIndex";

export function watchNamespaceConfig(index: ProjectIndex): vscode.Disposable {
  const run = () => {
    void applyNamespaceConfig(index).catch(() => undefined);
  };
  return vscode.Disposable.from(
    index.onDidChange(run),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("s8box.suppressNamespaceMismatch")) {
        run();
      }
    }),
  );
}

async function applyNamespaceConfig(index: ProjectIndex): Promise<void> {
  if (vscode.workspace.getConfiguration("s8box").get<boolean>("suppressNamespaceMismatch", true) === false) {
    return;
  }

  for (const project of index.projects) {
    const uri = vscode.Uri.joinPath(vscode.Uri.file(project.directory), ".editorconfig");
    await suppressNamespaceMismatch(uri);
  }
}

async function suppressNamespaceMismatch(uri: vscode.Uri): Promise<boolean> {
  const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
  let existing: string | undefined;
  if (open) {
    existing = open.getText();
  } else {
    try {
      existing = new TextDecoder("utf8").decode(await vscode.workspace.fs.readFile(uri));
    } catch {
      existing = undefined;
    }
  }

  if (existing?.includes(NAMESPACE_MARKER)) {
    return false;
  }

  const next = withNamespaceFolderSuppression(existing);
  if (next === undefined) {
    return false;
  }

  if (open) {
    const edit = new vscode.WorkspaceEdit();
    const end = open.lineAt(Math.max(open.lineCount - 1, 0)).range.end;
    edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), end), next);
    if (!await vscode.workspace.applyEdit(edit)) {
      return false;
    }
    return open.save();
  }

  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(next));
  return true;
}
