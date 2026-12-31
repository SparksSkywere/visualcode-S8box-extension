// Tracks the open script so library and framework lookup stay on that file.
import * as vscode from "vscode";
import { parseUsings } from "./lib/usings";
import type { LoadedProject, ProjectIndex } from "./projectIndex";

export interface ActiveScript {
  uri: vscode.Uri;
  project: LoadedProject;
  usings: string[];
  text: string;
}

export class ActiveFileContext implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private current: ActiveScript | undefined;

  readonly onDidChange = this.emitter.event;

  constructor(private readonly index: ProjectIndex) {
    this.subscriptions.push(index.onDidChange(() => this.refresh()));
    this.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => this.refresh()));
    this.subscriptions.push(vscode.workspace.onDidChangeTextDocument((event) => {
      if (this.current && event.document.uri.toString() === this.current.uri.toString()) {
        this.refresh();
      }
    }));
    this.refresh();
  }

  get script(): ActiveScript | undefined {
    return this.current;
  }

  refresh(): void {
    const next = readActiveScript(this.index);
    if (sameScript(this.current, next)) {
      this.current = next;
      return;
    }
    this.current = next;
    this.emitter.fire();
  }

  dispose(): void {
    this.emitter.dispose();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }
}

function readActiveScript(index: ProjectIndex): ActiveScript | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return undefined;
  }
  const document = editor.document;
  if (!isScriptDocument(document)) {
    return undefined;
  }
  const project = index.projectFor(document.uri);
  if (!project) {
    return undefined;
  }
  const text = document.getText();
  return {
    uri: document.uri,
    project,
    usings: parseUsings(text),
    text,
  };
}

function isScriptDocument(document: vscode.TextDocument): boolean {
  if (document.languageId === "csharp" || document.languageId === "razor") {
    return true;
  }
  return /\.(cs|razor)$/i.test(document.uri.fsPath);
}

function sameScript(left: ActiveScript | undefined, right: ActiveScript | undefined): boolean {
  if (!left || !right) {
    return left === right;
  }
  return left.uri.toString() === right.uri.toString()
    && left.project.uri.toString() === right.project.uri.toString()
    && left.usings.join("\n") === right.usings.join("\n");
}
