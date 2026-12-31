// Writes the special framework target next to each generated SANDBOX project.
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import {
  FRAMEWORK_TARGET_FILE,
  isOwnedFrameworkTarget,
  renderFrameworkTarget,
} from "./lib/frameworkTarget";
import type { LoadedProject, ProjectIndex } from "./projectIndex";

export async function syncFrameworkTargets(index: ProjectIndex | { projects: readonly LoadedProject[] }): Promise<number> {
  let updated = 0;
  for (const project of index.projects) {
    for (const directory of generatedProjectDirectories(project.directory)) {
      if (await writeFrameworkTarget(directory)) {
        updated++;
      }
    }
  }
  return updated;
}

function generatedProjectDirectories(projectDir: string): string[] {
  const found: string[] = [];
  for (const relative of ["Code", "code", "Editor", "editor"]) {
    const directory = path.join(projectDir, relative);
    if (hasSandboxProject(directory)) {
      found.push(directory);
    }
  }
  return found;
}

function hasSandboxProject(directory: string): boolean {
  let names: string[] = [];
  try {
    names = fs.readdirSync(directory);
  } catch {
    return false;
  }
  for (const name of names) {
    if (!name.toLowerCase().endsWith(".csproj") && name.toLowerCase() !== ".csproj") {
      continue;
    }
    try {
      if (fs.readFileSync(path.join(directory, name), "utf8").includes("SANDBOX")) {
        return true;
      }
    } catch {
      continue;
    }
  }
  return false;
}

async function writeFrameworkTarget(directory: string): Promise<boolean> {
  const file = path.join(directory, FRAMEWORK_TARGET_FILE);
  const next = renderFrameworkTarget(readEol(file));
  let current: string | undefined;
  try {
    current = fs.readFileSync(file, "utf8");
  } catch {
    current = undefined;
  }
  if (current !== undefined && !isOwnedFrameworkTarget(current)) {
    return false;
  }
  if (current === next) {
    return false;
  }
  await vscode.workspace.fs.writeFile(vscode.Uri.file(file), new TextEncoder().encode(next));
  return true;
}

function readEol(file: string): string {
  try {
    return fs.readFileSync(file, "utf8").includes("\r\n") ? "\r\n" : "\n";
  } catch {
    return process.platform === "win32" ? "\r\n" : "\n";
  }
}
