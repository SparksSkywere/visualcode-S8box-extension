import * as vscode from "vscode";
import type { ProjectIndex } from "./projectIndex";

const FILE_BASED_PROGRAMS = [
  "enableFileBasedPrograms",
  "enableFileBasedProgramsWhenAmbiguous",
] as const;

// Turns off file-based programs so scripts stay in the s&box .csproj.
export function watchCsharpHost(index: ProjectIndex): vscode.Disposable {
  const run = () => {
    void keepScriptsInProject(index).catch(() => undefined);
  };
  return vscode.Disposable.from(
    index.onDidChange(run),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("s8box.keepScriptsInCsharpProject")) {
        run();
      }
    }),
  );
}

async function keepScriptsInProject(index: ProjectIndex): Promise<void> {
  if (index.projects.length === 0) {
    return;
  }
  if (vscode.workspace.getConfiguration("s8box").get<boolean>("keepScriptsInCsharpProject", true) === false) {
    return;
  }

  const folders = new Map<string, vscode.WorkspaceFolder | undefined>();
  for (const project of index.projects) {
    const folder = vscode.workspace.getWorkspaceFolder(project.uri);
    folders.set(folder?.uri.toString() ?? "", folder);
  }

  for (const folder of folders.values()) {
    const config = vscode.workspace.getConfiguration("dotnet.projects", folder);
    for (const key of FILE_BASED_PROGRAMS) {
      if (!shouldDisable(config, key)) {
        continue;
      }
      const target = folder ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace;
      await config.update(key, false, target);
    }
  }
}

function shouldDisable(config: vscode.WorkspaceConfiguration, key: string): boolean {
  const inspected = config.inspect<boolean>(key);
  if (!inspected) {
    return false;
  }
  if (inspected.workspaceFolderValue !== undefined || inspected.workspaceValue !== undefined) {
    return false;
  }
  return inspected.globalValue !== false;
}
