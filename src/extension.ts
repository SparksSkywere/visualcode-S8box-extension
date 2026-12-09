// C# navigation stays with the C# extension. The project scan starts after activate returns.
import * as vscode from "vscode";
import { BaseLibraries } from "./baseLibraries";
import { registerCommands } from "./commands";
import { watchCsharpHost } from "./csharpHost";
import { ProjectDiagnostics } from "./diagnostics";
import { LanguageFeatures } from "./language";
import { watchNamespaceConfig } from "./namespaceConfig";
import { PassState } from "./passState";
import { ProjectIndex } from "./projectIndex";
import { ProjectTree } from "./tree";

export function activate(context: vscode.ExtensionContext): void {
  const index = new ProjectIndex();
  const libraries = new BaseLibraries(index);
  const passes = new PassState(context, index);
  const diagnostics = new ProjectDiagnostics(index, libraries);
  const language = new LanguageFeatures(index, passes);
  const tree = new ProjectTree(index, libraries);

  context.subscriptions.push(
    index,
    libraries,
    passes,
    diagnostics,
    language,
    tree,
    watchNamespaceConfig(index),
    watchCsharpHost(index),
  );
  registerCommands(context, index, passes, libraries);
  void index.refresh().catch(() => undefined);
}
