import * as vscode from "vscode";
import { syncCsprojText, intelliSenseReference } from "./lib/csproj";
import { type CompilePass, normalizeAssemblyReference, parseProject } from "./lib/project";
import { resolveManagedDirectory } from "./managed";
import type { LoadedProject } from "./projectIndex";

export async function updateGeneratedProjects(project: LoadedProject, pass: CompilePass, confirm = true): Promise<void> {
  const passLabel = pass === "server" ? "server" : pass === "client" ? "client" : "shared";
  if (confirm) {
    const choice = await vscode.window.showWarningMessage(
      `Update generated .csproj files for the ${passLabel} compile? The s&box editor may overwrite them the next time it compiles.`,
      { modal: true },
      "Update",
    );
    if (choice !== "Update") {
      return;
    }
  }

  const folder = vscode.Uri.file(project.directory);
  const exclude = "{**/node_modules/**,**/obj/**,**/bin/**}";
  const found = await Promise.all([
    vscode.workspace.findFiles(new vscode.RelativePattern(folder, "**/*.csproj"), exclude, 50),
    vscode.workspace.findFiles(new vscode.RelativePattern(folder, "**/.csproj"), exclude, 50),
  ]);
  const uris = new Map<string, vscode.Uri>();
  for (const uri of found.flat()) {
    uris.set(uri.toString(), uri);
  }

  const managed = resolveManagedDirectory(vscode.workspace.getConfiguration("s8box").get<string>("managedDirectory", ""));
  const parsed = parseProject((await vscode.workspace.openTextDocument(project.uri)).getText());
  const references = parsed.assemblies
    .map((reference) => normalizeAssemblyReference(reference))
    .filter((reference) => reference.length > 0)
    .map((reference) => intelliSenseReference(reference, project.directory, managed));

  let updated = 0;
  for (const uri of uris.values()) {
    const document = await vscode.workspace.openTextDocument(uri);
    const current = document.getText();
    if (!current.includes("<DefineConstants>") || !current.includes("SANDBOX")) {
      continue;
    }
    const next = syncCsprojText(current, parsed.defines, pass, references);
    if (next === current) {
      continue;
    }
    const edit = new vscode.WorkspaceEdit();
    const end = document.lineAt(document.lineCount - 1).range.end;
    edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), end), next);
    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) {
      continue;
    }
    await document.save();
    updated++;
  }

  if (updated === 0) {
    vscode.window.showWarningMessage("No generated .csproj with SANDBOX defines was found. Compile the project in the s&box editor once so it writes Code/.csproj.");
    return;
  }

  await restartLanguageServer();
  vscode.window.showInformationMessage(`Updated ${updated} generated project${updated === 1 ? "" : "s"} for the ${passLabel} compile.`);
}

async function restartLanguageServer(): Promise<void> {
  const commands = await vscode.commands.getCommands(true);
  if (commands.includes("dotnet.restartServer")) {
    await vscode.commands.executeCommand("dotnet.restartServer");
    return;
  }
  if (commands.includes("omnisharp.restart")) {
    await vscode.commands.executeCommand("omnisharp.restart");
  }
}
