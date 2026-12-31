// Problems on .sbproj files and generated .csproj files. C# type lookup stays with the C# extension.
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import type { BaseLibraries } from "./baseLibraries";
import { analyzeProject, type ProjectIssue } from "./lib/issues";
import { discoverLibraries } from "./lib/libraries";
import { assetsHintRoots, frameworkMajor, hostForFramework, readTargetFramework } from "./lib/sdk";
import { resolveManagedDirectory } from "./managed";
import type { LoadedProject, ProjectIndex } from "./projectIndex";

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
      issues.push(...locateIssues(project, managed));
      this.collection.set(project.uri, issues.map((issue) => toDiagnostic(project.text, issue)));
      for (const generated of generatedProjectIssues(project)) {
        next.add(generated.uri.toString());
        this.collection.set(generated.uri, generated.issues);
      }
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

function locateIssues(project: LoadedProject, managed: string | undefined): ProjectIssue[] {
  const issues: ProjectIssue[] = [];
  if (!managed) {
    issues.push({
      message: "The s&box managed assemblies folder was not found. System and Sandbox references stay unresolved until s8box.managedDirectory points at sbox/bin/managed.",
      severity: "warning",
      code: "managed-missing",
      offset: 0,
      length: 1,
    });
  }
  for (const library of discoverLibraries(project.directory)) {
    if (library.status === "missing-project") {
      issues.push({
        message: `${library.rootName}/${library.name} has no .sbproj, so the compiler skips that library and its types stay unresolved.`,
        severity: "warning",
        code: "library-missing-project",
        offset: 0,
        length: 1,
      });
    } else if (library.status === "multiple-projects") {
      issues.push({
        message: `${library.rootName}/${library.name} has more than one .sbproj, so the compiler skips that library.`,
        severity: "warning",
        code: "library-multiple-projects",
        offset: 0,
        length: 1,
      });
    }
  }
  return issues;
}

function generatedProjectIssues(project: LoadedProject): { uri: vscode.Uri; issues: vscode.Diagnostic[] }[] {
  const found: { uri: vscode.Uri; issues: vscode.Diagnostic[] }[] = [];
  const extra = assetsHintRoots(project.directory);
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
      const file = path.join(directory, name);
      let text: string;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        continue;
      }
      if (!text.includes("SANDBOX")) {
        continue;
      }
      const tfm = readTargetFramework(text);
      const major = tfm ? frameworkMajor(tfm) : undefined;
      if (!tfm || major === undefined || hostForFramework(tfm, undefined, extra)) {
        continue;
      }
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(0, 0, 0, 1),
        `This generated project targets ${tfm}. System.Collections.Generic and System.Text.Json stay unresolved until a .NET ${major} SDK is installed for this user.`,
        vscode.DiagnosticSeverity.Error,
      );
      diagnostic.source = "s&box";
      diagnostic.code = "sdk-unsupported-tfm";
      found.push({ uri: vscode.Uri.file(file), issues: [diagnostic] });
    }
  }
  return found;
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
