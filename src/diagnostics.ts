// Problems on .sbproj files. C# diagnostics stay with the C# extension.
import * as fs from "fs";
import * as vscode from "vscode";
import type { BaseLibraries } from "./baseLibraries";
import { analyzeProject, type ProjectIssue } from "./lib/issues";
import { resolveManagedDirectory } from "./managed";
import type { ProjectIndex } from "./projectIndex";

export class ProjectDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection("s8box");
  private readonly subscriptions: vscode.Disposable[] = [];
  private known = new Set<string>();

  constructor(
    private readonly index: ProjectIndex,
    libraries: BaseLibraries,
  ) {
    this.subscriptions.push(this.collection);
    this.subscriptions.push(index.onDidChange(() => this.refresh()));
    this.subscriptions.push(libraries.onDidChange(() => this.refresh()));
    this.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("s8box.managedDirectory")) {
        this.refresh();
      }
    }));
  }

  refresh(): void {
    if (this.index.projects.length === 0) {
      this.collection.clear();
      this.known.clear();
      return;
    }
    const next = new Set<string>();
    const managed = resolveManagedDirectory(vscode.workspace.getConfiguration("s8box").get<string>("managedDirectory", ""));
    for (const project of this.index.projects) {
      const key = project.uri.toString();
      next.add(key);
      const { issues } = analyzeProject(project.text, project.directory, managed, (candidate) => fs.existsSync(candidate));
      this.collection.set(project.uri, issues.map((issue) => toDiagnostic(project.text, issue)));
    }
    for (const key of this.known) {
      if (!next.has(key)) {
        this.collection.delete(vscode.Uri.parse(key));
      }
    }
    this.known = next;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }
}

function toDiagnostic(text: string, issue: ProjectIssue): vscode.Diagnostic {
  const start = positionAt(text, issue.offset);
  const end = positionAt(text, issue.offset + issue.length);
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(start.line, start.character, end.line, end.character),
    issue.message,
    issue.severity === "error"
      ? vscode.DiagnosticSeverity.Error
      : issue.severity === "warning"
        ? vscode.DiagnosticSeverity.Warning
        : vscode.DiagnosticSeverity.Information,
  );
  diagnostic.source = "s&box";
  diagnostic.code = issue.code;
  return diagnostic;
}

function positionAt(text: string, offset: number): { line: number; character: number } {
  let line = 0;
  let character = 0;
  const end = Math.min(Math.max(offset, 0), text.length);
  for (let index = 0; index < end; index++) {
    const code = text.charCodeAt(index);
    if (code === 10) {
      line++;
      character = 0;
    } else if (code !== 13) {
      character++;
    }
  }
  return { line, character };
}
