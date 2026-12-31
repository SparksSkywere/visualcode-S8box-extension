// Adds only the libraries and framework assemblies needed by the open file.
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import type { ActiveFileContext } from "./activeFile";
import { syncFrameworkTargets } from "./frameworkTarget";
import { syncFrameworkReferencesText, syncLibrarySourcesText } from "./lib/csproj";
import { frameworkReferencesForUsings } from "./lib/framework";
import { discoverLibraries, librariesForFile, libraryCompileItems } from "./lib/libraries";
import {
  assetsHintRoots,
  defaultDotnetHost,
  frameworkReferenceRoots,
  hostForFramework,
  hostSupportsFramework,
  readTargetFramework,
} from "./lib/sdk";
import type { LoadedProject, ProjectIndex } from "./projectIndex";

export function watchLibraryProjects(index: ProjectIndex, active: ActiveFileContext): vscode.Disposable {
  const run = () => {
    void syncActiveFileLibraries(active).catch(() => undefined);
  };
  const csprojWatchers = [
    vscode.workspace.createFileSystemWatcher("**/*.csproj"),
    vscode.workspace.createFileSystemWatcher("**/.csproj"),
  ];
  return vscode.Disposable.from(
    index.onDidChange(run),
    active.onDidChange(run),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("s8box.includeLibrarySources") || event.affectsConfiguration("s8box.dotnetPath")) {
        run();
      }
    }),
    ...csprojWatchers,
    ...csprojWatchers.map((watcher) => watcher.onDidChange(run)),
    ...csprojWatchers.map((watcher) => watcher.onDidCreate(run)),
  );
}

export async function syncAllLibraryProjects(index: ProjectIndex, active?: ActiveFileContext): Promise<void> {
  if (active) {
    await syncActiveFileLibraries(active);
    return;
  }
  const enabled = vscode.workspace.getConfiguration("s8box").get<boolean>("includeLibrarySources", true) !== false;
  for (const project of index.projects) {
    if (project.parsed.type.toLowerCase() === "library") {
      continue;
    }
    await syncLibraryProjects(project, enabled);
  }
}

export async function syncActiveFileLibraries(active: ActiveFileContext): Promise<number> {
  const script = active.script;
  if (!script) {
    return 0;
  }
  await syncFrameworkTargets({ projects: [script.project] }).catch(() => undefined);
  const enabled = vscode.workspace.getConfiguration("s8box").get<boolean>("includeLibrarySources", true) !== false;
  return syncFileLibraries(script.project, script.uri.fsPath, script.usings, enabled);
}

export async function syncLibraryProjects(project: LoadedProject, enabled = true): Promise<number> {
  await syncFrameworkTargets({ projects: [project] }).catch(() => undefined);
  const libraries = enabled ? discoverLibraries(project.directory) : [];
  let updated = 0;
  updated += await patchGeneratedProjects(project.directory, "game", libraries, (library) => library.sourceFiles, []);
  updated += await patchGeneratedProjects(project.directory, "editor", libraries, (library) => library.editorFiles, []);
  return updated;
}

export async function syncFileLibraries(
  project: LoadedProject,
  filePath: string,
  usings: readonly string[],
  enabled = true,
): Promise<number> {
  const discovered = enabled ? discoverLibraries(project.directory) : [];
  const libraries = enabled ? librariesForFile(discovered, usings, filePath) : [];
  const kind = fileKind(project.directory, filePath);
  const filesFor = kind === "editor"
    ? (library: { sourceFiles: readonly string[]; editorFiles: readonly string[] }) => library.editorFiles
    : (library: { sourceFiles: readonly string[]; editorFiles: readonly string[] }) => library.sourceFiles;
  const framework = frameworkReferencesForFile(project, usings);
  return patchGeneratedProjects(project.directory, kind, libraries, filesFor, framework);
}

function frameworkReferencesForFile(project: LoadedProject, usings: readonly string[]) {
  const generated = readGeneratedProject(project.directory);
  const tfm = generated ? readTargetFramework(generated.text) : undefined;
  if (!tfm) {
    return [];
  }
  const configured = vscode.workspace.getConfiguration("s8box").get<string>("dotnetPath", "").trim();
  const extra = [...assetsHintRoots(project.directory), configured ? path.dirname(configured) : ""].filter(Boolean);
  const selected = hostForFramework(tfm, undefined, extra);
  if (selected && hostSupportsFramework(selected, tfm)) {
    return [];
  }
  const current = defaultDotnetHost();
  const host = selected ?? current;
  if (!host) {
    return [];
  }
  return frameworkReferencesForUsings(usings, frameworkReferenceRoots(host.directory, tfm));
}

async function patchGeneratedProjects(
  projectDir: string,
  kind: "game" | "editor",
  libraries: readonly { name: string; directory: string; sourceFiles: readonly string[]; editorFiles: readonly string[] }[],
  filesFor: (library: { sourceFiles: readonly string[]; editorFiles: readonly string[] }) => readonly string[],
  framework: readonly { include: string; hintPath: string }[],
): Promise<number> {
  const folder = kind === "editor" ? path.join(projectDir, "Editor") : path.join(projectDir, "Code");
  const fallback = kind === "editor" ? path.join(projectDir, "editor") : path.join(projectDir, "code");
  const directory = fs.existsSync(folder) ? folder : fs.existsSync(fallback) ? fallback : undefined;
  if (!directory) {
    return 0;
  }

  let names: string[];
  try {
    names = fs.readdirSync(directory);
  } catch {
    return 0;
  }

  const existing = existingSourceNames(directory);
  const items = libraryCompileItems(
    directory,
    libraries.map((library) => ({ name: library.name, directory: library.directory, files: filesFor(library) })),
    existing,
  );
  let updated = 0;
  for (const name of names) {
    if (!name.toLowerCase().endsWith(".csproj") && name.toLowerCase() !== ".csproj") {
      continue;
    }
    const file = path.join(directory, name);
    let current: string;
    try {
      current = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (!current.includes("SANDBOX")) {
      continue;
    }
    const next = syncFrameworkReferencesText(syncLibrarySourcesText(current, items), framework);
    if (next === current) {
      continue;
    }
    if (!await writeCsproj(file, next)) {
      continue;
    }
    updated++;
  }
  return updated;
}

async function writeCsproj(file: string, next: string): Promise<boolean> {
  const uri = vscode.Uri.file(file);
  const open = vscode.workspace.textDocuments.find((document) => document.uri.fsPath === file);
  if (open) {
    const edit = new vscode.WorkspaceEdit();
    const end = open.lineAt(Math.max(open.lineCount - 1, 0)).range.end;
    edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), end), next);
    if (!await vscode.workspace.applyEdit(edit)) {
      return false;
    }
    await open.save();
    return true;
  }
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(next));
  return true;
}

function readGeneratedProject(projectDir: string): { file: string; text: string } | undefined {
  for (const relative of ["Code", "code", "Editor", "editor"]) {
    const directory = path.join(projectDir, relative);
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
      const file = path.join(directory, name);
      try {
        const text = fs.readFileSync(file, "utf8");
        if (text.includes("SANDBOX")) {
          return { file, text };
        }
      } catch {
        continue;
      }
    }
  }
  return undefined;
}

function fileKind(projectDir: string, filePath: string): "game" | "editor" {
  const relative = path.relative(projectDir, filePath).replace(/\\/g, "/").toLowerCase();
  return relative === "editor" || relative.startsWith("editor/") ? "editor" : "game";
}

function existingSourceNames(directory: string): Set<string> {
  const names = new Set<string>();
  walkNames(directory, names);
  return names;
}

function walkNames(directory: string, names: Set<string>): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const lower = entry.name.toLowerCase();
      if (lower === "obj" || lower === "bin" || lower.startsWith(".")) {
        continue;
      }
      walkNames(full, names);
      continue;
    }
    if (/\.(cs|razor)$/i.test(entry.name)) {
      names.add(entry.name.toLowerCase());
    }
  }
}
