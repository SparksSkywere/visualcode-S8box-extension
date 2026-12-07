import * as path from "path";
import * as vscode from "vscode";
import { inactiveLineSpans } from "./lib/preprocessor";
import {
  activeSymbols,
  describeSymbol,
  fileIsIncluded,
  matchingReplacements,
  scriptLensLabel,
} from "./lib/project";
import type { PassState } from "./passState";
import type { ProjectIndex } from "./projectIndex";

const TRIGGER_CHARACTERS = ["#", " ", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_".split("")];

export class LanguageFeatures implements vscode.Disposable {
  private readonly inactive: vscode.TextEditorDecorationType;
  private readonly lenses: CodeLensSource;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly index: ProjectIndex,
    private readonly passes: PassState,
  ) {
    this.inactive = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: "rgba(128, 128, 128, 0.18)",
      overviewRulerColor: "rgba(128, 128, 128, 0.7)",
      overviewRulerLane: vscode.OverviewRulerLane.Left,
    });
    this.lenses = new CodeLensSource(index, passes);
    this.subscriptions.push(this.inactive);
    this.subscriptions.push(this.lenses);
    this.subscriptions.push(vscode.languages.registerCodeLensProvider({ language: "csharp" }, this.lenses));
    this.subscriptions.push(vscode.languages.registerHoverProvider({ language: "csharp" }, {
      provideHover: (document, position) => this.hover(document, position),
    }));
    this.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: "csharp" }, {
      provideCompletionItems: (document, position) => this.complete(document, position),
    }, ...TRIGGER_CHARACTERS));
    this.subscriptions.push(index.onDidChange(() => this.refresh()));
    this.subscriptions.push(passes.onDidChange(() => this.refresh()));
    this.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(() => this.refreshDecorations()));
    this.subscriptions.push(vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === "csharp") {
        this.refreshDecorations();
      }
    }));
    this.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("s8box.highlightInactiveRegions")) {
        this.refreshDecorations();
      }
    }));
    this.refreshDecorations();
  }

  refresh(): void {
    this.lenses.refresh();
    this.refreshDecorations();
  }

  dispose(): void {
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  private hover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const line = document.lineAt(position.line).text;
    if (!isDirectiveLine(line)) {
      return undefined;
    }
    const word = document.getWordRangeAtPosition(position, /[A-Za-z_][A-Za-z0-9_]*/);
    if (!word || !word.contains(position)) {
      return undefined;
    }
    const symbol = document.getText(word);
    const project = this.index.projectFor(document.uri);
    const markdown = new vscode.MarkdownString(describeSymbol(
      symbol,
      project?.parsed.defines ?? [],
      project?.parsed.replacements ?? [],
    ));
    return new vscode.Hover(markdown, word);
  }

  private complete(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
    const line = document.lineAt(position.line).text;
    if (!inDirectiveExpression(line, position.character)) {
      return undefined;
    }
    const project = this.index.projectFor(document.uri);
    const defines = new Set(project?.parsed.defines ?? []);
    const replacementSymbols = new Set((project?.parsed.replacements ?? []).map((replacement) => replacement.symbol));
    const names = unique([
      "SERVER",
      "CLIENT",
      "SANDBOX",
      "DEBUG",
      ...(project?.parsed.defines ?? []),
      ...replacementSymbols,
      "true",
      "false",
    ]);
    const word = document.getWordRangeAtPosition(position, /[A-Za-z_][A-Za-z0-9_]*/);
    return names.map((name) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Constant);
      item.detail = symbolDetail(name, defines, replacementSymbols);
      item.documentation = new vscode.MarkdownString(describeSymbol(name, project?.parsed.defines ?? [], project?.parsed.replacements ?? []));
      item.sortText = `0-${name}`;
      if (word) {
        item.range = word;
      }
      return item;
    });
  }

  private refreshDecorations(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.decorate(editor);
    }
  }

  private decorate(editor: vscode.TextEditor): void {
    if (editor.document.languageId !== "csharp") {
      return;
    }
    const enabled = vscode.workspace.getConfiguration("s8box").get<boolean>("highlightInactiveRegions", true);
    const pass = this.passes.current;
    if (!enabled || pass === "all" || editor.document.getText().length > 200_000) {
      editor.setDecorations(this.inactive, []);
      return;
    }

    const project = this.index.projectFor(editor.document.uri);
    if (!project) {
      editor.setDecorations(this.inactive, []);
      return;
    }

    const relative = path.relative(project.directory, editor.document.uri.fsPath);
    const match = matchingReplacements(relative, project.parsed.replacements, project.parsed.ignoreFolders);
    if (match.ignoredFolder) {
      editor.setDecorations(this.inactive, []);
      return;
    }

    const symbols = activeSymbols(project.parsed.defines, pass);
    if (match.matches.length > 0 && !fileIsIncluded(match.matches, symbols)) {
      const last = editor.document.lineCount - 1;
      editor.setDecorations(this.inactive, [new vscode.Range(0, 0, last, editor.document.lineAt(last).range.end.character)]);
      return;
    }

    const spans = inactiveLineSpans(editor.document.getText(), symbols);
    editor.setDecorations(this.inactive, spans.map((span) => new vscode.Range(
      span.start,
      0,
      span.end,
      editor.document.lineAt(span.end).range.end.character,
    )));
  }
}

class CodeLensSource implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;

  constructor(
    private readonly index: ProjectIndex,
    private readonly passes: PassState,
  ) {}

  refresh(): void {
    this.emitter.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const project = this.index.projectFor(document.uri);
    if (!project) {
      return [];
    }
    const relative = path.relative(project.directory, document.uri.fsPath);
    const match = matchingReplacements(relative, project.parsed.replacements, project.parsed.ignoreFolders);
    const title = scriptLensLabel({
      pass: this.passes.current,
      defines: project.parsed.defines,
      ignoredFolder: match.ignoredFolder,
      wraps: match.matches,
    });
    const tooltip = match.ignoredFolder
      ? `Ignored because '${match.ignoredFolder}' is in IgnoreFolders.`
      : "Click to choose the server compile, the client compile, or all branches.";
    return [new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), {
      title,
      command: "s8box.setCompilePass",
      tooltip,
    })];
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

function isDirectiveLine(line: string): boolean {
  return /^[ \t]*#(if|elif|else|define)\b/.test(line);
}

function inDirectiveExpression(line: string, character: number): boolean {
  const prefix = line.slice(0, character);
  if (/^[ \t]*#(if|elif|define)\b/.test(prefix)) {
    return true;
  }
  const hash = line.indexOf("#");
  return hash >= 0 && character >= hash && /^[ \t]*#(if|elif|define)\b/.test(line);
}

function symbolDetail(name: string, defines: ReadonlySet<string>, replacements: ReadonlySet<string>): string {
  if (name === "true" || name === "false") {
    return "Preprocessor literal";
  }
  if (name === "SERVER") {
    return "Server compile pass";
  }
  if (name === "CLIENT") {
    return "Client compile pass";
  }
  if (defines.has(name)) {
    return "Define constant";
  }
  if (replacements.has(name)) {
    return "File directive";
  }
  return "s&box symbol";
}

function unique(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value);
      result.push(value);
    }
  }
  return result;
}
