// Skips Assets and Exports. The live .sbproj sits next to Code and Editor.
// Library folders stay in the scan so a library .sbproj is listed.
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { parseProject, type ParsedProject } from "./lib/project";

const INCLUDE = "{**/.sbproj,**/*.sbproj}";
const EXCLUDE = "{**/node_modules/**,**/.git/**,**/obj/**,**/bin/**,**/Assets/**,**/assets/**,**/.vs/**,**/.sbox/**,**/Exports/**,**/exports/**}";

export interface LoadedProject {
  uri: vscode.Uri;
  directory: string;
  text: string;
  parsed: ParsedProject;
}

export class ProjectIndex implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly watchers: vscode.FileSystemWatcher[];
  private readonly subscriptions: vscode.Disposable[] = [];
  private libraryWatchers: vscode.Disposable[] = [];
  private libraryWatchersKey = "";
  private items: LoadedProject[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;

  readonly onDidChange = this.emitter.event;

  constructor() {
    this.watchers = [
      vscode.workspace.createFileSystemWatcher("**/.sbproj"),
      vscode.workspace.createFileSystemWatcher("**/*.sbproj"),
    ];
    for (const watcher of this.watchers) {
      this.subscriptions.push(watcher.onDidCreate(() => this.schedule()));
      this.subscriptions.push(watcher.onDidChange(() => this.schedule()));
      this.subscriptions.push(watcher.onDidDelete(() => this.schedule()));
      this.subscriptions.push(watcher);
    }
    this.subscriptions.push(vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.fsPath.endsWith(".sbproj")) {
        this.schedule();
      }
    }));
    this.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => this.schedule()));
  }

  get projects(): readonly LoadedProject[] {
    return this.items;
  }

  projectFor(uri: vscode.Uri): LoadedProject | undefined {
    let best: LoadedProject | undefined;
    for (const project of this.items) {
      const relative = path.relative(project.directory, uri.fsPath);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        continue;
      }
      if (!best || project.directory.length > best.directory.length) {
        best = project;
      }
    }
    return best;
  }

  projectByUri(uri: string): LoadedProject | undefined {
    return this.items.find((project) => project.uri.toString() === uri);
  }

  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const projects = await this.scan();
    if (generation !== this.generation) {
      return;
    }
    this.items = projects;
    if (!sameDirectories(this.libraryWatchersKey, projects)) {
      this.rewatchLibraries(projects);
    }
    await vscode.commands.executeCommand("setContext", "s8box.hasProject", projects.length > 0);
    this.emitter.fire();
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.emitter.dispose();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    for (const watcher of this.libraryWatchers) {
      watcher.dispose();
    }
  }

  private rewatchLibraries(projects: readonly LoadedProject[]): void {
    for (const watcher of this.libraryWatchers) {
      watcher.dispose();
    }
    this.libraryWatchers = [];
    this.libraryWatchersKey = projects.map((project) => project.directory).sort().join("|");
    for (const project of projects) {
      for (const name of ["Libraries", "Library"]) {
        const directory = path.join(project.directory, name);
        if (!fsExists(directory)) {
          continue;
        }
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(directory, "**/*"));
        watcher.onDidCreate(() => this.schedule());
        watcher.onDidChange(() => this.schedule());
        watcher.onDidDelete(() => this.schedule());
        this.libraryWatchers.push(watcher);
      }
    }
  }

  private schedule(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      void this.refresh();
    }, 200);
  }

  private async scan(): Promise<LoadedProject[]> {
    const found = await vscode.workspace.findFiles(INCLUDE, EXCLUDE, 100);
    const uris = new Map<string, vscode.Uri>();
    for (const uri of found) {
      if (uri.fsPath.endsWith(".sbproj")) {
        uris.set(uri.toString(), uri);
      }
    }

    const projects = await Promise.all([...uris.values()].map((uri) => this.load(uri)));
    projects.sort((a, b) => a.parsed.title.localeCompare(b.parsed.title) || a.uri.fsPath.localeCompare(b.uri.fsPath));
    return projects;
  }

  private async load(uri: vscode.Uri): Promise<LoadedProject> {
    const directory = path.dirname(uri.fsPath);
    try {
      const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
      const text = open ? open.getText() : new TextDecoder("utf8").decode(await vscode.workspace.fs.readFile(uri));
      return { uri, directory, text, parsed: parseProject(text) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const parsed = parseProject("");
      parsed.errors.push({ offset: 0, length: 1, message: `Could not read project file: ${message}` });
      parsed.title = path.basename(uri.fsPath);
      return { uri, directory, text: "", parsed };
    }
  }
}

function sameDirectories(key: string, projects: readonly LoadedProject[]): boolean {
  return key === projects.map((project) => project.directory).sort().join("|");
}

function fsExists(directory: string): boolean {
  try {
    return fs.statSync(directory).isDirectory();
  } catch {
    return false;
  }
}
