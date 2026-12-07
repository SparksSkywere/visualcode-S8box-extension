import * as vscode from "vscode";
import { isPassSymbol } from "./lib/project";
import { type ProjectNode } from "./nodes";
import type { LoadedProject, ProjectIndex } from "./projectIndex";

export class ProjectTree implements vscode.Disposable {
  private readonly provider: ProjectTreeProvider;
  private readonly view: vscode.TreeView<ProjectNode>;

  constructor(index: ProjectIndex) {
    this.provider = new ProjectTreeProvider(index);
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

  constructor(private readonly index: ProjectIndex) {
    this.subscription = index.onDidChange(() => this.emitter.fire(undefined));
  }

  getTreeItem(element: ProjectNode): vscode.TreeItem {
    const project = this.index.projectByUri(element.uri);
    const item = new vscode.TreeItem(labelFor(element, project));
    item.id = nodeId(element);
    item.contextValue = element.kind;
    item.description = descriptionFor(element, project);
    item.tooltip = tooltipFor(element, project);
    item.iconPath = iconFor(element);

    if (element.kind === "project" || element.kind === "defineGroup" || element.kind === "assemblyGroup" || element.kind === "replacementGroup") {
      item.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
    } else {
      item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      item.command = { command: "s8box.revealInSbproj", title: "Open in .sbproj", arguments: [element] };
    }

    if (element.kind === "project" && project) {
      item.resourceUri = project.uri;
    }
    return item;
  }

  getChildren(element?: ProjectNode): ProjectNode[] {
    if (!element) {
      return this.index.projects.map((project) => ({ kind: "project", uri: project.uri.toString() }));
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
          { kind: "assemblyGroup", uri: element.uri },
        ];
      case "defineGroup":
        return project.parsed.defines.map((symbol) => ({ kind: "define", uri: element.uri, symbol }));
      case "replacementGroup":
        return project.parsed.replacements.map((replacement) => ({
          kind: "replacement",
          uri: element.uri,
          pattern: replacement.pattern,
          symbol: replacement.symbol,
        }));
      case "assemblyGroup":
        return project.parsed.assemblies.map((reference) => ({ kind: "assembly", uri: element.uri, reference }));
      default:
        return [];
    }
  }

  dispose(): void {
    this.subscription.dispose();
    this.emitter.dispose();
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
    case "define":
      return element.symbol;
    case "assembly":
      return element.reference;
    case "replacement":
      return element.pattern;
  }
}

function descriptionFor(element: ProjectNode, project: LoadedProject | undefined): string | undefined {
  switch (element.kind) {
    case "project":
      return project ? vscode.workspace.asRelativePath(project.uri) : undefined;
    case "defineGroup":
      return project && !project.parsed.definesAreValid ? "invalid" : undefined;
    case "replacement":
      return element.symbol;
    case "assemblyGroup":
      return project?.parsed.whitelist === false ? "whitelist off" : undefined;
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
  if (element.kind === "replacement") {
    return `Files ending in ${element.pattern} are wrapped in #if ${element.symbol}.`;
  }
  if (element.kind === "assembly") {
    return element.reference;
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
      return new vscode.ThemeIcon("library");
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
    return "Whitelist is off. Assembly references are compiled, and the package cannot be published.";
  }
  if (project.parsed.whitelist === true) {
    return "Whitelist is on. Only Sandbox.* and Facepunch.* assembly references are compiled.";
  }
  return "Whitelist is not set, so the package stays sandboxed. Set Compiler.Whitelist to false before referencing other assemblies.";
}

function nodeId(element: ProjectNode): string {
  switch (element.kind) {
    case "define":
      return `${element.uri}::define::${element.symbol}`;
    case "assembly":
      return `${element.uri}::assembly::${element.reference}`;
    case "replacement":
      return `${element.uri}::replacement::${element.pattern}`;
    default:
      return `${element.uri}::${element.kind}`;
  }
}
