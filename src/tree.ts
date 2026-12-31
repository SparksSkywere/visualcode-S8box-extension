// Sidebar for compiler settings. Scripts and assets are not listed.
import * as vscode from "vscode";
import type { ActiveFileContext } from "./activeFile";
import type { BaseLibraries } from "./baseLibraries";
import { discoverLibraries, librariesForFile } from "./lib/libraries";
import { defineEntries, directiveEntries, engineAssemblyEntries, projectAssemblyEntries } from "./lib/listings";
import { isPassSymbol } from "./lib/project";
import { ENGINE_NODE_URI, type ProjectNode } from "./nodes";
import type { LoadedProject, ProjectIndex } from "./projectIndex";

export class ProjectTree implements vscode.Disposable {
  private readonly provider: ProjectTreeProvider;
  private readonly view: vscode.TreeView<ProjectNode>;

  constructor(index: ProjectIndex, libraries: BaseLibraries, active: ActiveFileContext) {
    this.provider = new ProjectTreeProvider(index, libraries, active);
    this.view = vscode.window.createTreeView("s8box.projects", { treeDataProvider: this.provider, showCollapseAll: true });
  }

  dispose(): void {
    this.view.dispose();
    this.provider.dispose();
  }
}

class ProjectTreeProvider implements vscode.TreeDataProvider<ProjectNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<ProjectNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly subscription: vscode.Disposable;

  constructor(
    private readonly index: ProjectIndex,
    private readonly libraries: BaseLibraries,
    private readonly active: ActiveFileContext,
  ) {
    this.subscription = vscode.Disposable.from(
      index.onDidChange(() => this.emitter.fire(undefined)),
      libraries.onDidChange(() => this.emitter.fire(undefined)),
      active.onDidChange(() => this.emitter.fire(undefined)),
    );
  }

  getTreeItem(element: ProjectNode): vscode.TreeItem {
    const project = this.index.projectByUri(element.uri);
    const item = new vscode.TreeItem(labelFor(element, project));
    item.id = nodeId(element);
    item.contextValue = "builtin" in element && element.builtin ? "builtin" : element.kind;
    item.description = descriptionFor(element, project, element.kind === "libraryGroup" && project ? this.librariesFor(project).length : undefined);
    item.tooltip = tooltipFor(element, project);
    item.iconPath = iconFor(element);

    if (element.kind === "engineGroup") {
      item.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
    } else if (element.kind === "project" || element.kind.endsWith("Group")) {
      item.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
    } else {
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      if (element.kind === "library") {
        item.command = { command: "s8box.revealLibrary", title: "Open Library Folder", arguments: [element] };
        item.resourceUri = vscode.Uri.file(element.directory);
      } else if (!("builtin" in element && element.builtin)) {
        item.command = { command: "s8box.revealInSbproj", title: "Open in .sbproj", arguments: [element] };
      }
    }

    if (element.kind === "project" && project) {
      item.resourceUri = project.uri;
    }
    return item;
  }

  getChildren(element?: ProjectNode): ProjectNode[] {
    if (!element) {
      const roots: ProjectNode[] = [];
      if (this.libraries.names().length > 0) {
        roots.push({ kind: "engineGroup", uri: ENGINE_NODE_URI });
      }
      for (const project of this.visibleProjects()) {
        roots.push({ kind: "project", uri: project.uri.toString() });
      }
      return roots;
    }
    if (element.kind === "engineGroup") {
      return engineAssemblyEntries(this.libraries.names()).map((entry) => ({
        kind: "assembly" as const,
        uri: element.uri,
        reference: entry.reference,
        builtin: true,
      }));
    }
    const project = this.index.projectByUri(element.uri);
    if (!project) {
      return [];
    }
    switch (element.kind) {
      case "project":
        return [
          { kind: "defineGroup", uri: element.uri },
          { kind: "replacementGroup", uri: element.uri },
          { kind: "libraryGroup", uri: element.uri },
          { kind: "assemblyGroup", uri: element.uri },
        ];
      case "libraryGroup":
        return this.librariesFor(project).map((library) => ({
          kind: "library" as const,
          uri: element.uri,
          name: library.name,
          directory: library.directory,
          status: library.status,
        }));
      case "defineGroup":
        return defineEntries(project.parsed.definesRaw, project.parsed.defines).map((entry) => ({
          kind: "define" as const,
          uri: element.uri,
          symbol: entry.symbol,
          builtin: entry.builtin,
        }));
      case "replacementGroup":
        return directiveEntries(project.parsed.replacements).map((entry) => ({
          kind: "replacement" as const,
          uri: element.uri,
          pattern: entry.pattern,
          symbol: entry.symbol,
          builtin: entry.builtin,
        }));
      case "assemblyGroup":
        return projectAssemblyEntries(project.parsed.assemblies, this.libraries.names()).map((entry) => ({
          kind: "assembly" as const,
          uri: element.uri,
          reference: entry.reference,
          builtin: false,
        }));
      default:
        return [];
    }
  }

  dispose(): void {
    this.subscription.dispose();
    this.emitter.dispose();
  }

  private visibleProjects(): readonly LoadedProject[] {
    const script = this.active.script;
    if (!script) {
      return this.index.projects;
    }
    return this.index.projects.filter((project) => project.uri.toString() === script.project.uri.toString());
  }

  private librariesFor(project: LoadedProject) {
    const libraries = discoverLibraries(project.directory);
    const script = this.active.script;
    if (!script || script.project.uri.toString() !== project.uri.toString()) {
      return libraries;
    }
    return librariesForFile(libraries, script.usings, script.uri.fsPath);
  }
}

function labelFor(element: ProjectNode, project: LoadedProject | undefined): string {
  switch (element.kind) {
    case "project":
      return project?.parsed.title ?? "S&box project";
    case "defineGroup":
      return "Define constants";
    case "replacementGroup":
      return "File directives";
    case "assemblyGroup":
      return "Assembly references";
    case "libraryGroup":
      return "Libraries";
    case "library":
      return element.name;
    case "engineGroup":
      return "Engine";
    case "define":
      return element.symbol;
    case "assembly":
      return element.reference;
    case "replacement":
      return element.pattern || element.symbol;
  }
}

function descriptionFor(element: ProjectNode, project: LoadedProject | undefined, libraryCount?: number): string | undefined {
  switch (element.kind) {
    case "project":
      return project ? vscode.workspace.asRelativePath(project.uri) : undefined;
    case "defineGroup":
      return project && !project.parsed.definesAreValid ? "invalid" : undefined;
    case "replacement":
      return element.pattern ? element.symbol : undefined;
    case "engineGroup":
      return "s&box install";
    case "assemblyGroup":
      return project?.parsed.whitelist === false ? "whitelist off" : undefined;
    case "libraryGroup":
      return libraryCount === undefined ? undefined : libraryCount === 0 ? "none" : String(libraryCount);
    case "library":
      return element.status === "ready" ? undefined : element.status === "missing-project" ? "no .sbproj" : "multiple .sbproj";
    default:
      return undefined;
  }
}

function tooltipFor(element: ProjectNode, project: LoadedProject | undefined): string | undefined {
  if (element.kind === "project" && project) {
    return whitelistText(project);
  }
  if (element.kind === "define" && isPassSymbol(element.symbol)) {
    return `${element.symbol} is normally supplied by the compiler for one pass only.`;
  }
  if (element.kind === "replacement" && element.pattern) {
    return `${element.pattern} → ${element.symbol}`;
  }
  if (element.kind === "assembly") {
    return element.reference;
  }
  if (element.kind === "library") {
    if (element.status === "missing-project") {
      return `${element.directory}\nThis folder is skipped by the s&box compiler until it contains exactly one .sbproj.`;
    }
    if (element.status === "multiple-projects") {
      return `${element.directory}\nThis folder has more than one .sbproj, so the compiler skips it.`;
    }
    return element.directory;
  }
  return undefined;
}

function iconFor(element: ProjectNode): vscode.ThemeIcon {
  switch (element.kind) {
    case "project":
      return new vscode.ThemeIcon("symbol-structure");
    case "defineGroup":
      return new vscode.ThemeIcon("symbol-constant");
    case "replacementGroup":
      return new vscode.ThemeIcon("file-code");
    case "assemblyGroup":
    case "libraryGroup":
    case "engineGroup":
      return new vscode.ThemeIcon("library");
    case "library":
      return new vscode.ThemeIcon(element.status === "ready" ? "library" : "warning");
    case "define":
      return new vscode.ThemeIcon(isPassSymbol(element.symbol) ? "warning" : "symbol-constant");
    case "assembly":
      return new vscode.ThemeIcon("library");
    case "replacement":
      return new vscode.ThemeIcon("file-code");
  }
}

function whitelistText(project: LoadedProject): string {
  if (project.parsed.whitelist === false) {
    return "Whitelist off";
  }
  return "Whitelist on";
}

function nodeId(element: ProjectNode): string {
  switch (element.kind) {
    case "define":
      return `${element.uri}::define::${element.symbol}`;
    case "assembly":
      return `${element.uri}::assembly::${element.reference}`;
    case "library":
      return `${element.uri}::library::${element.directory}`;
    case "replacement":
      return `${element.uri}::replacement::${element.pattern}::${element.symbol}`;
    default:
      return `${element.uri}::${element.kind}`;
  }
}
