import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { syncFrameworkTargets } from "./frameworkTarget";
import {
  assetsHintRoots,
  defaultDotnetHost,
  frameworkMajor,
  hostForFramework,
  hostSupportsFramework,
  listDotnetHosts,
  readTargetFramework,
  sdkChannelForFramework,
} from "./lib/sdk";
import { hostEnvironment, mergeWorkspaceSettings } from "./lib/workspaceSettings";
import type { ProjectIndex } from "./projectIndex";
import { installUserSdk } from "./sdkInstall";

const FILE_BASED_PROGRAMS = [
  "dotnet.projects.enableFileBasedPrograms",
  "dotnet.projects.enableFileBasedProgramsWhenAmbiguous",
] as const;

let appliedHost = "";
let reloadPrompted = "";
let installPrompted = "";
let installing = false;

// Turns off file-based programs so scripts stay in the s&box .csproj.
// Points C# at a host that can load the generated target framework.
export function watchCsharpHost(index: ProjectIndex): vscode.Disposable {
  const run = () => {
    void syncCsharpHost(index).catch(() => undefined);
  };
  return vscode.Disposable.from(
    index.onDidChange(run),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("s8box.keepScriptsInCsharpProject") || event.affectsConfiguration("s8box.dotnetPath")) {
        run();
      }
    }),
  );
}

async function syncCsharpHost(index: ProjectIndex): Promise<void> {
  if (index.projects.length === 0) {
    return;
  }
  await keepScriptsInProject(index).catch(() => undefined);
  await syncFrameworkTargets(index).catch(() => undefined);
  await selectDotnetHost(index);
}

export async function installMatchingSdk(index: ProjectIndex): Promise<void> {
  installPrompted = "";
  await syncCsharpHost(index);
}

async function keepScriptsInProject(index: ProjectIndex): Promise<void> {
  if (vscode.workspace.getConfiguration("s8box").get<boolean>("keepScriptsInCsharpProject", true) === false) {
    return;
  }

  const patch: Record<string, unknown> = {};
  for (const key of FILE_BASED_PROGRAMS) {
    const config = vscode.workspace.getConfiguration();
    const inspected = config.inspect<boolean>(key);
    if (inspected?.workspaceFolderValue !== undefined || inspected?.workspaceValue !== undefined) {
      continue;
    }
    if (inspected?.globalValue === false) {
      continue;
    }
    patch[key] = false;
  }
  if (Object.keys(patch).length === 0) {
    return;
  }
  for (const folder of workspaceFolders(index).values()) {
    await writeFolderSettings(folder, patch);
  }
}

async function selectDotnetHost(index: ProjectIndex): Promise<void> {
  const tfm = generatedTargetFramework(index);
  if (!tfm) {
    return;
  }
  const extra = extraHostRoots(index);
  let selected = hostForFramework(tfm, undefined, extra);
  const current = defaultDotnetHost();
  if (!selected) {
    selected = await acquireFrameworkHost(tfm, extra);
  }
  if (!selected || hostSupportsFramework(current, tfm)) {
    return;
  }

  let changed = false;
  for (const folder of workspaceFolders(index).values()) {
    const config = vscode.workspace.getConfiguration("dotnet", folder);
    const existing = config.get<string>("projectSdkPath", "").trim();
    if (existing && existing !== selected.executable && existingHostSupports(existing, tfm, extra)) {
      continue;
    }
    const existingEnv = config.get<Record<string, string>>("server.environmentVariables") ?? {};
    const patch = {
      "dotnet.projectSdkPath": selected.executable,
      "dotnet.server.environmentVariables": hostEnvironment(existingEnv, selected.directory),
    };
    if (await writeFolderSettings(folder, patch)) {
      changed = true;
    }
  }

  if (!changed && appliedHost === selected.executable) {
    return;
  }
  appliedHost = selected.executable;
  if (reloadPrompted === selected.executable) {
    return;
  }
  reloadPrompted = selected.executable;
  const choice = await vscode.window.showInformationMessage(
    `C# is using a .NET SDK that cannot load ${tfm}. The workspace is now pointed at ${selected.executable}. Reload the window so references resolve.`,
    "Reload Window",
  );
  if (choice === "Reload Window") {
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
}

async function acquireFrameworkHost(tfm: string, extra: readonly string[]) {
  const channel = sdkChannelForFramework(tfm);
  const major = frameworkMajor(tfm);
  if (!channel || major === undefined || installing) {
    return undefined;
  }
  if (installPrompted !== tfm) {
    installPrompted = tfm;
    const choice = await vscode.window.showInformationMessage(
      `This s&box project targets ${tfm}. Install the .NET ${major} SDK for this user so System references resolve on this computer?`,
      "Install SDK",
    );
    if (choice !== "Install SDK") {
      return undefined;
    }
  } else {
    return hostForFramework(tfm, undefined, extra);
  }

  installing = true;
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Installing the .NET ${major} SDK` },
      () => installUserSdk(channel),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(`Could not install the .NET ${major} SDK. ${message}`);
    return undefined;
  } finally {
    installing = false;
  }
  return hostForFramework(tfm, undefined, extra);
}

function existingHostSupports(executable: string, tfm: string, extra: readonly string[]): boolean {
  const directory = executable.toLowerCase().endsWith("dotnet.exe") || executable.toLowerCase().endsWith("dotnet")
    ? path.dirname(executable)
    : executable;
  return listDotnetHosts(undefined, [...extra, directory]).some((host) =>
    host.directory.toLowerCase() === path.resolve(directory).toLowerCase() && hostSupportsFramework(host, tfm)
  );
}

async function writeFolderSettings(
  folder: vscode.WorkspaceFolder | undefined,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const root = folder?.uri ?? vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!root) {
    return false;
  }
  const uri = vscode.Uri.joinPath(root, ".vscode", "settings.json");
  let existing: string | undefined;
  try {
    existing = new TextDecoder("utf8").decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    existing = undefined;
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(root, ".vscode"));
  }
  const next = mergeWorkspaceSettings(existing, patch);
  if (existing === next) {
    return false;
  }
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(next));
  return true;
}

function extraHostRoots(index: ProjectIndex): string[] {
  const roots: string[] = [];
  const configured = vscode.workspace.getConfiguration("s8box").get<string>("dotnetPath", "").trim();
  if (configured) {
    const executable = path.basename(configured).toLowerCase();
    roots.push(executable === "dotnet.exe" || executable === "dotnet" ? path.dirname(configured) : configured);
  }
  for (const project of index.projects) {
    roots.push(...assetsHintRoots(project.directory));
  }
  return roots;
}

function generatedTargetFramework(index: ProjectIndex): string | undefined {
  for (const project of index.projects) {
    for (const relative of ["Code", "code", "Editor", "editor"]) {
      const directory = path.join(project.directory, relative);
      let names: string[] = [];
      try {
        names = fs.readdirSync(directory);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.toLowerCase().endsWith(".csproj") && name.toLowerCase() !== ".csproj") {
          continue;
        }
        try {
          const text = fs.readFileSync(path.join(directory, name), "utf8");
          if (!text.includes("SANDBOX")) {
            continue;
          }
          const tfm = readTargetFramework(text);
          if (tfm) {
            return tfm;
          }
        } catch {
          continue;
        }
      }
    }
  }
  return undefined;
}

function workspaceFolders(index: ProjectIndex): Map<string, vscode.WorkspaceFolder | undefined> {
  const folders = new Map<string, vscode.WorkspaceFolder | undefined>();
  for (const project of index.projects) {
    const folder = vscode.workspace.getWorkspaceFolder(project.uri);
    folders.set(folder?.uri.toString() ?? "", folder);
  }
  return folders;
}

