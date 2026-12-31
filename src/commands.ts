// Commands write the .sbproj. That is the file the compiler reads.
import * as path from "path";
import * as vscode from "vscode";
import { findNodeAtLocation, parseTree } from "jsonc-parser";
import type { BaseLibraries } from "./baseLibraries";
import { installMatchingSdk } from "./csharpHost";
import { updateGeneratedProjects } from "./csprojSync";
import {
  type CompilerDraft,
  formatDefines,
  hasTrailingSemicolon,
  isPassSymbol,
  isValidSymbol,
  normalizeAssemblyReference,
  normalizePattern,
  parseDefines,
  suggestFileDirective,
  symbolForPattern,
  transformCompiler,
  whitelistAllows,
} from "./lib/project";
import { isEngineAssembly } from "./lib/listings";
import { isProjectNode } from "./nodes";
import type { PassState } from "./passState";
import type { LoadedProject, ProjectIndex } from "./projectIndex";

export function registerCommands(
  context: vscode.ExtensionContext,
  index: ProjectIndex,
  passes: PassState,
  libraries: BaseLibraries,
): void {
  const register = (id: string, handler: (...args: unknown[]) => unknown) => {
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));
  };

  register("s8box.refresh", () => index.refresh());
  register("s8box.setCompilePass", () => pickPass(passes));
  register("s8box.addDefine", (arg) => addDefine(index, arg));
  register("s8box.removeDefine", (arg) => removeDefine(index, arg));
  register("s8box.addReplacementDirective", (arg) => addReplacement(index, arg));
  register("s8box.removeReplacementDirective", (arg) => removeReplacement(index, arg));
  register("s8box.addServerClientDirectives", (arg) => addStandardDirectives(index, arg));
  register("s8box.addAssemblyReference", (arg) => addAssembly(index, passes, libraries, arg, false));
  register("s8box.addAssemblyReferenceFromFile", (arg) => addAssembly(index, passes, libraries, arg, true));
  register("s8box.removeAssemblyReference", (arg) => removeAssembly(index, arg));
  register("s8box.wrapSelection", (arg) => wrapSelection(index, arg));
  register("s8box.revealInSbproj", (arg) => reveal(index, arg));
  register("s8box.setManagedDirectory", () => chooseManagedDirectory());
  register("s8box.updateGeneratedProjects", (arg) => updateFromCommand(index, passes, arg));
  register("s8box.revealLibrary", (arg) => revealLibrary(arg));
  register("s8box.installDotnetSdk", () => installMatchingSdk(index));
}

async function pickPass(passes: PassState): Promise<void> {
  const pick = await vscode.window.showQuickPick([
    { label: "Server", description: "Read the compile where SERVER is defined", pass: "server" as const },
    { label: "Client", description: "Read the compile where CLIENT is defined", pass: "client" as const },
    { label: "All branches", description: "Leave both passes visible", pass: "all" as const },
  ], { title: "S&box compile pass", placeHolder: "Which compile should script directives follow?" });
  if (pick) {
    await passes.set(pick.pass);
  }
}

async function addDefine(index: ProjectIndex, arg: unknown): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project || !ensureShape(project, "defines")) {
    return;
  }
  const value = await vscode.window.showInputBox({
    title: "Define constant",
    placeHolder: "MY_FEATURE",
    prompt: "Symbol defined for every compile. SERVER and CLIENT are already supplied per pass.",
    validateInput: (input) => isValidSymbol(input.trim()) ? undefined : "Use a letter or underscore, then letters, digits, or underscores.",
  });
  if (!value) {
    return;
  }
  const symbol = value.trim();
  if (parseDefines(project.parsed.definesRaw).includes(symbol)) {
    vscode.window.showInformationMessage(`${symbol} is already defined.`);
    return;
  }
  if (isPassSymbol(symbol)) {
    const proceed = await vscode.window.showWarningMessage(
      `${symbol} is defined for one compile pass. Adding it to DefineConstants defines it for both the server and the client.`,
      { modal: true },
      "Add Anyway",
    );
    if (proceed !== "Add Anyway") {
      return;
    }
  }
  await editProject(project, (draft) => {
    const symbols = parseDefines(draft.definesRaw);
    if (!symbols.includes(symbol)) {
      symbols.push(symbol);
      draft.definesRaw = formatDefines(symbols, hasTrailingSemicolon(draft.definesRaw));
    }
  });
}

async function removeDefine(index: ProjectIndex, arg: unknown): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project || !ensureShape(project, "defines")) {
    return;
  }
  const symbol = isProjectNode(arg) && arg.kind === "define"
    ? arg.symbol
    : await pickString("Remove define constant", project.parsed.defines);
  if (!symbol) {
    return;
  }
  await editProject(project, (draft) => {
    draft.definesRaw = formatDefines(parseDefines(draft.definesRaw).filter((entry) => entry !== symbol), hasTrailingSemicolon(draft.definesRaw));
  });
}

async function addReplacement(index: ProjectIndex, arg: unknown): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project || !ensureShape(project, "replacements")) {
    return;
  }
  const fileName = fileNameFrom(arg);
  const suggested = fileName ? suggestFileDirective(fileName) : undefined;
  const choice = await vscode.window.showQuickPick([
    { label: ".Server.cs", description: "SERVER", pattern: ".Server.cs", symbol: "SERVER" },
    { label: ".Client.cs", description: "CLIENT", pattern: ".Client.cs", symbol: "CLIENT" },
    { label: "Custom...", description: "", pattern: "", symbol: "" },
  ], { title: "File directive" });
  if (!choice) {
    return;
  }
  if (choice.pattern) {
    await storeReplacement(project, choice.pattern, choice.symbol);
    return;
  }
  const patternValue = await vscode.window.showInputBox({
    title: "File directive suffix",
    value: suggested?.pattern ?? fileName ?? ".Server.cs",
    prompt: "Filename suffix. Matching files are wrapped in #if SYMBOL. .Server.cs is the usual server suffix.",
    validateInput: (input) => normalizePattern(input) ? undefined : "Enter a suffix such as .Server.cs, without spaces.",
  });
  if (!patternValue) {
    return;
  }
  const pattern = normalizePattern(patternValue);
  if (!pattern) {
    return;
  }
  const symbolValue = await vscode.window.showInputBox({
    title: "Directive symbol",
    value: suggested?.symbol || symbolForPattern(pattern) || "SERVER",
    validateInput: (input) => isValidSymbol(input.trim()) ? undefined : "Use a letter or underscore, then letters, digits, or underscores.",
  });
  if (!symbolValue) {
    return;
  }
  const symbol = symbolValue.trim();
  await storeReplacement(project, pattern, symbol);
}

async function storeReplacement(project: LoadedProject, pattern: string, symbol: string): Promise<void> {
  const current = project.parsed.replacementMap[pattern];
  if (current === symbol) {
    vscode.window.showInformationMessage(`${pattern} already wraps files in ${symbol}.`);
    return;
  }
  if (current && !await confirmReplace(pattern, current, symbol)) {
    return;
  }
  await editProject(project, (draft) => {
    draft.replacements[pattern] = symbol;
  });
}

async function removeReplacement(index: ProjectIndex, arg: unknown): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project || !ensureShape(project, "replacements")) {
    return;
  }
  const pattern = isProjectNode(arg) && arg.kind === "replacement"
    ? arg.pattern
    : await pickString("Remove file directive", project.parsed.replacements.map((replacement) => `${replacement.pattern} → ${replacement.symbol}`));
  if (!pattern) {
    return;
  }
  const key = pattern.includes(" → ") ? pattern.slice(0, pattern.indexOf(" → ")) : pattern;
  await editProject(project, (draft) => {
    delete draft.replacements[key];
  });
}

async function addStandardDirectives(index: ProjectIndex, arg: unknown): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project || !ensureShape(project, "replacements")) {
    return;
  }
  const picks = await vscode.window.showQuickPick([
    { label: ".Server.cs", description: "Wrap in SERVER", picked: true, pattern: ".Server.cs", symbol: "SERVER" },
    { label: ".Client.cs", description: "Wrap in CLIENT", picked: true, pattern: ".Client.cs", symbol: "CLIENT" },
  ], { canPickMany: true, title: "Server and client file directives" });
  if (!picks || picks.length === 0) {
    return;
  }
  const replacements = { ...project.parsed.replacementMap };
  for (const pick of picks) {
    const current = replacements[pick.pattern];
    if (current && current !== pick.symbol && !await confirmReplace(pick.pattern, current, pick.symbol)) {
      continue;
    }
    replacements[pick.pattern] = pick.symbol;
  }
  await editProject(project, (draft) => {
    draft.replacements = replacements;
  });
}

async function addAssembly(
  index: ProjectIndex,
  passes: PassState,
  libraries: BaseLibraries,
  arg: unknown,
  fromFile: boolean,
): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project || !ensureShape(project, "assemblies")) {
    return;
  }
  const picked = fromFile ? await pickDlls() : await typeAssembly();
  if (!picked || picked.length === 0) {
    return;
  }
  const incoming = picked.filter((reference) => !isEngineAssembly(reference, libraries.names()));
  if (incoming.length === 0) {
    vscode.window.showInformationMessage("Engine assemblies are already included.");
    return;
  }
  const changed = await editProject(project, (draft) => {
    for (const reference of incoming) {
      if (!draft.assemblies.some((entry) => entry.toLowerCase() === reference.toLowerCase())) {
        draft.assemblies.push(reference);
      }
    }
  });
  if (changed !== "updated") {
    if (changed === "unchanged") {
      vscode.window.showInformationMessage("Those assemblies are already referenced.");
    }
    return;
  }
  const blocked = incoming.filter((reference) => project.parsed.whitelist !== false && !whitelistAllows(reference));
  const message = blocked.length > 0
    ? `Added ${incoming.join(", ")}. ${blocked.join(", ")} will not compile while the whitelist is on. Set Compiler.Whitelist to false for a standalone or tool project.`
    : `Added ${incoming.join(", ")} to ${project.parsed.title}.`;
  const update = blocked.length > 0
    ? await vscode.window.showWarningMessage(message, "Update IntelliSense")
    : await vscode.window.showInformationMessage(message, "Update IntelliSense");
  if (update === "Update IntelliSense") {
    await updateGeneratedProjects(project, passes.current, false);
  }
}

async function removeAssembly(index: ProjectIndex, arg: unknown): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project || !ensureShape(project, "assemblies")) {
    return;
  }
  const reference = isProjectNode(arg) && arg.kind === "assembly"
    ? arg.reference
    : await pickString("Remove assembly reference", project.parsed.assemblies);
  if (!reference) {
    return;
  }
  await editProject(project, (draft) => {
    draft.assemblies = draft.assemblies.filter((entry) => entry !== reference);
  });
}

async function wrapSelection(index: ProjectIndex, _arg: unknown): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "csharp") {
    vscode.window.showWarningMessage("Open a C# script to wrap in a directive.");
    return;
  }
  const project = index.projectFor(editor.document.uri) ?? (index.projects.length === 1 ? index.projects[0] : undefined);
  const symbols = unique([
    "SERVER",
    "CLIENT",
    ...(project?.parsed.defines ?? []),
    ...(project?.parsed.replacements.map((replacement) => replacement.symbol) ?? []),
  ]);
  const pick = await vscode.window.showQuickPick([
    ...symbols.map((symbol) => ({ label: symbol, description: symbolDescription(symbol, project) })),
    { label: "Custom symbol...", description: "Type a define constant", symbol: "" },
  ], { title: "Wrap in directive" });
  if (!pick) {
    return;
  }
  const custom = "symbol" in pick;
  let symbol = custom ? "" : pick.label;
  if (custom) {
    const typed = await vscode.window.showInputBox({
      title: "Directive symbol",
      validateInput: (input) => isValidSymbol(input.trim()) ? undefined : "Use a letter or underscore, then letters, digits, or underscores.",
    });
    if (!typed) {
      return;
    }
    symbol = typed.trim();
  }
  await wrapEditorSelection(editor, symbol);
}

async function revealLibrary(arg: unknown): Promise<void> {
  if (!isProjectNode(arg) || arg.kind !== "library") {
    return;
  }
  const uri = vscode.Uri.file(arg.directory);
  await vscode.commands.executeCommand("revealInExplorer", uri);
}

async function reveal(index: ProjectIndex, arg: unknown): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project) {
    return;
  }
  const document = await vscode.workspace.openTextDocument(project.uri);
  const editor = await vscode.window.showTextDocument(document);
  const jsonPath = revealPath(project, arg);
  if (!jsonPath) {
    return;
  }
  const tree = parseTree(document.getText());
  const node = tree ? findNodeAtLocation(tree, jsonPath) : undefined;
  if (!node) {
    return;
  }
  const start = document.positionAt(node.offset);
  const end = document.positionAt(node.offset + node.length);
  editor.selection = new vscode.Selection(start, end);
  editor.revealRange(new vscode.Range(start, end), vscode.TextEditorRevealType.InCenter);
}

async function chooseManagedDirectory(): Promise<void> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    title: "s&box bin/managed folder",
    openLabel: "Use this folder",
  });
  if (!picked || picked.length === 0) {
    return;
  }
  const target = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
  await vscode.workspace.getConfiguration("s8box").update("managedDirectory", picked[0].fsPath, target);
  vscode.window.showInformationMessage(`Managed assemblies folder set to ${picked[0].fsPath}.`);
}

async function updateFromCommand(index: ProjectIndex, passes: PassState, arg: unknown): Promise<void> {
  const project = await resolveProject(index, arg);
  if (!project) {
    return;
  }
  if (project.parsed.errors.length > 0) {
    vscode.window.showErrorMessage("Fix the JSON errors in the .sbproj before updating generated projects.");
    return;
  }
  await updateGeneratedProjects(project, passes.current);
}

async function editProject(project: LoadedProject, change: (draft: CompilerDraft) => void): Promise<"updated" | "unchanged" | "failed"> {
  const document = await vscode.workspace.openTextDocument(project.uri);
  let next: string;
  try {
    next = transformCompiler(document.getText(), change);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(message);
    return "failed";
  }
  if (next === document.getText()) {
    return "unchanged";
  }
  const edit = new vscode.WorkspaceEdit();
  const end = document.lineAt(document.lineCount - 1).range.end;
  edit.replace(document.uri, new vscode.Range(new vscode.Position(0, 0), end), next);
  const applied = await vscode.workspace.applyEdit(edit);
  if (!applied) {
    vscode.window.showErrorMessage("Could not edit the .sbproj.");
    return "failed";
  }
  return "updated";
}

async function resolveProject(index: ProjectIndex, arg: unknown): Promise<LoadedProject | undefined> {
  if (isProjectNode(arg)) {
    return index.projectByUri(arg.uri) ?? missingProject();
  }
  const uri = asUri(arg) ?? vscode.window.activeTextEditor?.document.uri;
  if (uri) {
    const match = index.projectFor(uri) ?? index.projectByUri(uri.toString());
    if (match) {
      return match;
    }
  }
  if (index.projects.length === 1) {
    return index.projects[0];
  }
  if (index.projects.length === 0) {
    return missingProject();
  }
  const pick = await vscode.window.showQuickPick(index.projects.map((project) => ({
    label: project.parsed.title,
    description: vscode.workspace.asRelativePath(project.uri),
    project,
  })), { title: "S&box project" });
  return pick?.project;
}

function missingProject(): undefined {
  vscode.window.showWarningMessage("No .sbproj file in this workspace.");
  return undefined;
}

function ensureShape(project: LoadedProject, part: "defines" | "assemblies" | "replacements"): boolean {
  if (project.parsed.errors.length > 0) {
    vscode.window.showErrorMessage("Fix the JSON errors in the .sbproj before changing it.");
    return false;
  }
  if (part === "defines" && !project.parsed.definesAreValid) {
    vscode.window.showErrorMessage("DefineConstants must be a string before it can be edited.");
    return false;
  }
  if (part === "assemblies" && !project.parsed.assembliesAreValid) {
    vscode.window.showErrorMessage("AssemblyReferences must be an array of strings before it can be edited.");
    return false;
  }
  if (part === "replacements" && !project.parsed.replacementsAreValid) {
    vscode.window.showErrorMessage("ReplacementDirectives must be an object of suffixes to symbols before it can be edited.");
    return false;
  }
  return true;
}

function asUri(value: unknown): vscode.Uri | undefined {
  if (value instanceof vscode.Uri) {
    return value;
  }
  if (Array.isArray(value) && value[0] instanceof vscode.Uri) {
    return value[0];
  }
  return undefined;
}

function fileNameFrom(arg: unknown): string | undefined {
  const uri = asUri(arg);
  if (uri && uri.fsPath.toLowerCase().endsWith(".cs")) {
    return path.basename(uri.fsPath);
  }
  const active = vscode.window.activeTextEditor?.document;
  if (active && active.languageId === "csharp") {
    return path.basename(active.uri.fsPath);
  }
  return undefined;
}

async function pickString(title: string, values: readonly string[]): Promise<string | undefined> {
  if (values.length === 0) {
    vscode.window.showInformationMessage("Nothing to remove.");
    return undefined;
  }
  const pick = await vscode.window.showQuickPick(values.map((value) => ({ label: value })), { title });
  return pick?.label;
}

async function pickDlls(): Promise<string[] | undefined> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectMany: true,
    filters: { Assembly: ["dll"] },
    title: "Assemblies to reference",
    openLabel: "Reference",
  });
  if (!picked) {
    return undefined;
  }
  return picked.map((uri) => normalizeAssemblyReference(uri.fsPath)).filter((reference) => reference.length > 0);
}

async function typeAssembly(): Promise<string[] | undefined> {
  const value = await vscode.window.showInputBox({
    title: "Assembly reference",
    placeHolder: "Sandbox.Menu or C:/libs/MyLib",
    prompt: "Assembly name, or a path without the .dll extension.",
    validateInput: (input) => normalizeAssemblyReference(input) ? undefined : "Enter an assembly name or path.",
  });
  if (!value) {
    return undefined;
  }
  const reference = normalizeAssemblyReference(value);
  return reference ? [reference] : undefined;
}

async function confirmReplace(pattern: string, current: string, next: string): Promise<boolean> {
  const choice = await vscode.window.showWarningMessage(
    `${pattern} already wraps files in ${current}. Replace it with ${next}?`,
    { modal: true },
    "Replace",
  );
  return choice === "Replace";
}

function symbolDescription(symbol: string, project: LoadedProject | undefined): string {
  if (symbol === "SERVER") {
    return "Server compile";
  }
  if (symbol === "CLIENT") {
    return "Client compile";
  }
  if (project?.parsed.defines.includes(symbol)) {
    return "Define constant";
  }
  return "File directive";
}

async function wrapEditorSelection(editor: vscode.TextEditor, symbol: string): Promise<void> {
  const selection = editor.selection;
  if (selection.isEmpty) {
    const at = new vscode.Position(selection.start.line, 0);
    await editor.insertSnippet(new vscode.SnippetString(`#if ${symbol}\n$0\n#endif\n`), at);
    return;
  }
  const range = expandToLines(editor.document, selection);
  const text = editor.document.getText(range);
  await editor.edit((builder) => {
    builder.replace(range, `#if ${symbol}\n${text}\n#endif`);
  });
}

function expandToLines(document: vscode.TextDocument, selection: vscode.Selection): vscode.Range {
  const start = new vscode.Position(selection.start.line, 0);
  const endLine = selection.end.character === 0 && selection.end.line > selection.start.line
    ? selection.end.line - 1
    : selection.end.line;
  return new vscode.Range(start, document.lineAt(endLine).range.end);
}

function revealPath(project: LoadedProject, arg: unknown): (string | number)[] | undefined {
  const base = project.parsed.compilerPath;
  if (!isProjectNode(arg)) {
    return base;
  }
  switch (arg.kind) {
    case "define":
    case "defineGroup":
      return [...base, "DefineConstants"];
    case "assembly": {
      const index = project.parsed.assemblies.indexOf(arg.reference);
      return index >= 0 ? [...base, "AssemblyReferences", index] : [...base, "AssemblyReferences"];
    }
    case "assemblyGroup":
      return [...base, "AssemblyReferences"];
    case "replacement":
      return [...base, "ReplacementDirectives", arg.pattern];
    case "replacementGroup":
      return [...base, "ReplacementDirectives"];
    default:
      return base;
  }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}
