import * as vscode from "vscode";
import { registerCommands } from "./commands";
import { ProjectDiagnostics } from "./diagnostics";
import { LanguageFeatures } from "./language";
import { PassState } from "./passState";
import { ProjectIndex } from "./projectIndex";
import { ProjectTree } from "./tree";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const index = new ProjectIndex();
  const passes = new PassState(context, index);
  const diagnostics = new ProjectDiagnostics(index);
  const language = new LanguageFeatures(index, passes);
  const tree = new ProjectTree(index);

  context.subscriptions.push(index, passes, diagnostics, language, tree);
  registerCommands(context, index, passes);

  await index.refresh();
  await vscode.commands.executeCommand("setContext", "s8box.loaded", true);
  diagnostics.refresh();
  language.refresh();
}

export function deactivate(): void {
  // Subscriptions dispose themselves.
}
