// Reloads engine DLLs while a project is open. Closes the watcher otherwise.
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { resolveManagedDirectory } from "./managed";
import type { ProjectIndex } from "./projectIndex";

const BASE_ASSEMBLIES = [
  "Sandbox.System.dll",
  "Sandbox.Engine.dll",
  "Sandbox.Filesystem.dll",
  "Sandbox.Reflection.dll",
  "Sandbox.Mounting.dll",
];

export class BaseLibraries implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private fsWatcher: fs.FSWatcher | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private directory: string | undefined;
  private stamp = "";

  readonly onDidChange = this.emitter.event;

  constructor(private readonly index: ProjectIndex) {
    this.subscriptions.push(index.onDidChange(() => this.sync()));
    this.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("s8box.managedDirectory")) {
        this.sync();
      }
    }));
  }

  names(): string[] {
    if (!this.directory) {
      return [];
    }
    let files: string[];
    try {
      files = fs.readdirSync(this.directory);
    } catch {
      return [];
    }
    return files
      .filter((name) => /^(Sandbox|Facepunch)\..+\.dll$/i.test(name))
      .map((name) => name.replace(/\.dll$/i, ""))
      .sort((a, b) => a.localeCompare(b));
  }

  private sync(): void {
    if (this.index.projects.length === 0) {
      this.unload();
      return;
    }

    const managed = resolveManagedDirectory(vscode.workspace.getConfiguration("s8box").get<string>("managedDirectory", ""));
    if (!managed) {
      this.unload();
      return;
    }

    const next = fingerprint(managed);
    const changed = this.directory === managed && this.stamp !== "" && next !== this.stamp;
    const moved = this.directory !== managed;
    this.directory = managed;
    this.stamp = next;
    if (moved) {
      this.rewatch(managed);
    }
    if (changed) {
      this.emitter.fire();
    }
  }

  dispose(): void {
    this.unload();
    this.emitter.dispose();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  private rewatch(directory: string): void {
    this.fsWatcher?.close();
    this.fsWatcher = undefined;
    try {
      this.fsWatcher = fs.watch(directory, { persistent: false }, () => {
        if (this.timer) {
          clearTimeout(this.timer);
        }
        this.timer = setTimeout(() => this.sync(), 400);
      });
    } catch {
      this.fsWatcher = undefined;
    }
  }

  private unload(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.fsWatcher?.close();
    this.fsWatcher = undefined;
    this.directory = undefined;
    this.stamp = "";
  }
}

function fingerprint(directory: string): string {
  const parts: string[] = [];
  for (const name of BASE_ASSEMBLIES) {
    try {
      const stat = fs.statSync(path.join(directory, name));
      parts.push(`${name}:${stat.size}:${Math.trunc(stat.mtimeMs)}`);
    } catch {
      parts.push(`${name}:0`);
    }
  }
  return parts.join("|");
}
