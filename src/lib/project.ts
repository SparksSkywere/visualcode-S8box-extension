import * as path from "path";
import {
  applyEdits,
  type Edit,
  type FormattingOptions,
  modify,
  parse,
  type ParseError,
  printParseErrorCode,
} from "jsonc-parser";

export type CompilePass = "server" | "client" | "all";

export const PASS_SYMBOLS = ["SERVER", "CLIENT"] as const;

export interface Replacement {
  pattern: string;
  symbol: string;
}

export interface TextSpan {
  offset: number;
  length: number;
  message: string;
}

export interface ParsedProject {
  errors: TextSpan[];
  compilerPath: (string | number)[];
  compilerFound: boolean;
  title: string;
  definesRaw: string | undefined;
  definesAreValid: boolean;
  defines: string[];
  assembliesAreValid: boolean;
  assemblies: string[];
  replacementsAreValid: boolean;
  replacements: Replacement[];
  replacementMap: Record<string, string>;
  ignoreFolders: string[];
  ignoreFoldersAreValid: boolean;
  whitelist: boolean | undefined;
  whitelistIsValid: boolean;
  hasDistinctAssemblyReferences: boolean;
}

export interface CompilerDraft {
  definesRaw: string | undefined;
  assemblies: string[];
  replacements: Record<string, string>;
}

export function parseProject(text: string): ParsedProject {
  const body = stripBom(text);
  const errors: ParseError[] = [];
  const root = parse(body.text, errors, { allowTrailingComma: true }) as unknown;
  const parsedErrors = errors.map((error) => ({
    offset: error.offset + body.bom,
    length: Math.max(error.length, 1),
    message: `Invalid JSON (${printParseErrorCode(error.error)}).`,
  }));

  const empty = emptyProject(parsedErrors);
  if (parsedErrors.length > 0 || root === undefined || root === null || typeof root !== "object" || Array.isArray(root)) {
    if (parsedErrors.length === 0) {
      empty.errors.push({ offset: 0, length: Math.max(text.length, 1), message: "The project file must be a JSON object." });
    }
    return empty;
  }

  const record = root as Record<string, unknown>;
  const located = locateCompiler(record);
  const compiler = located.value;
  const defines = readDefines(compiler);
  const assemblies = readAssemblies(compiler);
  const replacements = readReplacements(compiler);
  const ignore = readIgnoreFolders(compiler);
  const whitelist = readWhitelist(compiler);

  return {
    errors: parsedErrors,
    compilerPath: located.path,
    compilerFound: located.found,
    title: readTitle(record),
    definesRaw: defines.raw,
    definesAreValid: defines.valid,
    defines: defines.symbols,
    assembliesAreValid: assemblies.valid,
    assemblies: assemblies.values,
    replacementsAreValid: replacements.valid,
    replacements: replacements.values,
    replacementMap: replacements.map,
    ignoreFolders: ignore.values,
    ignoreFoldersAreValid: ignore.valid,
    whitelist: whitelist.value,
    whitelistIsValid: whitelist.valid,
    hasDistinctAssemblyReferences: compiler !== undefined && Object.prototype.hasOwnProperty.call(compiler, "DistinctAssemblyReferences"),
  };
}

export function transformCompiler(text: string, change: (draft: CompilerDraft) => void): string {
  const body = stripBom(text);
  const project = parseProject(text);
  if (project.errors.length > 0) {
    throw new Error("The .sbproj file has JSON errors.");
  }

  const draft: CompilerDraft = {
    definesRaw: project.definesRaw,
    assemblies: project.assemblies.slice(),
    replacements: { ...project.replacementMap },
  };
  const before = JSON.stringify(draft);
  change(draft);
  if (JSON.stringify(draft) === before) {
    return text;
  }

  let next = prepareMetadata(body.text, project);
  const formatting = detectFormatting(next);
  const compilerPath = parseProject(next).compilerPath;

  if (draft.definesRaw !== project.definesRaw) {
    next = applyProperty(next, [...compilerPath, "DefineConstants"], draft.definesRaw ?? "", formatting);
  }
  if (JSON.stringify(draft.assemblies) !== JSON.stringify(project.assemblies)) {
    next = applyProperty(next, [...compilerPath, "AssemblyReferences"], draft.assemblies, formatting);
  }
  if (JSON.stringify(draft.replacements) !== JSON.stringify(project.replacementMap)) {
    next = applyProperty(next, [...compilerPath, "ReplacementDirectives"], draft.replacements, formatting);
  }

  return body.bom ? `\uFEFF${next}` : next;
}

export function parseDefines(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  return value.split(";").map((part) => part.trim()).filter((part) => part.length > 0);
}

export function formatDefines(symbols: readonly string[], trailingSemicolon: boolean): string {
  const body = symbols.join(";");
  if (!body) {
    return "";
  }
  return trailingSemicolon ? `${body};` : body;
}

export function hasTrailingSemicolon(value: string | undefined): boolean {
  return !!value && /;\s*$/.test(value);
}

export function isValidSymbol(symbol: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(symbol);
}

export function isPassSymbol(symbol: string): boolean {
  return symbol === "SERVER" || symbol === "CLIENT";
}

export function normalizeAssemblyReference(input: string): string {
  let value = input.trim();
  if (value.startsWith("\"") && value.endsWith("\"") && value.length >= 2) {
    value = value.slice(1, -1).trim();
  }
  value = value.replace(/\\/g, "/").replace(/\.dll$/i, "").replace(/\/+$/, "");
  return value;
}

export function assemblySimpleName(reference: string): string {
  const normalized = reference.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? normalized : normalized.slice(slash + 1);
}

export function isPathReference(reference: string): boolean {
  return /[\\/]/.test(reference) || /^[A-Za-z]:/.test(reference);
}

export function whitelistAllows(reference: string): boolean {
  const name = assemblySimpleName(reference);
  return name.startsWith("Sandbox.") || name.startsWith("Facepunch.");
}

/**
 * Files to look for. `undefined` means a simple name cannot be checked
 * because the managed assemblies folder is unknown.
 */
export function assemblyCandidates(reference: string, projectDir: string, managedDir: string | undefined): string[] | undefined {
  if (isPathReference(reference)) {
    const absolute = path.isAbsolute(reference) ? reference : path.resolve(projectDir, reference);
    return [absolute, `${absolute}.dll`, `${absolute}.DLL`];
  }
  if (!managedDir) {
    return undefined;
  }
  return [path.join(managedDir, `${reference}.dll`), path.join(managedDir, `${reference}.DLL`)];
}

export type AssemblyCheck = "found" | "missing" | "unchecked";

export function checkAssembly(
  reference: string,
  projectDir: string,
  managedDir: string | undefined,
  exists: (candidate: string) => boolean,
): AssemblyCheck {
  const candidates = assemblyCandidates(reference, projectDir, managedDir);
  if (!candidates) {
    return "unchecked";
  }
  return candidates.some((candidate) => exists(candidate)) ? "found" : "missing";
}

export function normalizePattern(pattern: string): string | undefined {
  const value = pattern.trim().replace(/\\/g, "/");
  if (!value || /\s/.test(value) || value.includes("\"")) {
    return undefined;
  }
  return value;
}

/** Filename suffix match, which is how published projects use `.Server.cs`. */
export function patternMatches(pattern: string, relativePath: string): boolean {
  const relative = relativePath.replace(/\\/g, "/").toLowerCase();
  const fileName = relative.slice(relative.lastIndexOf("/") + 1);
  const needle = pattern.replace(/\\/g, "/").toLowerCase();
  if (!needle) {
    return false;
  }
  if (needle.includes("/")) {
    return relative.endsWith(needle);
  }
  return fileName.endsWith(needle) || relative.endsWith(needle);
}

export function ignoredFolderName(relativePath: string, ignoreFolders: readonly string[]): string | undefined {
  const relative = relativePath.replace(/\\/g, "/");
  const directory = relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "";
  const segments = relative.split("/");
  for (const folder of ignoreFolders) {
    const needle = folder.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").toLowerCase();
    if (!needle) {
      continue;
    }
    if (!needle.includes("/") && segments.slice(0, -1).some((segment) => segment.toLowerCase() === needle)) {
      return folder;
    }
    if (directory.toLowerCase() === needle || directory.toLowerCase().startsWith(`${needle}/`)) {
      return folder;
    }
  }
  return undefined;
}

export function matchingReplacements(
  relativePath: string,
  replacements: readonly Replacement[],
  ignoreFolders: readonly string[],
): { ignoredFolder?: string; matches: Replacement[] } {
  const ignoredFolder = ignoredFolderName(relativePath, ignoreFolders);
  if (ignoredFolder) {
    return { ignoredFolder, matches: [] };
  }
  return { matches: replacements.filter((replacement) => patternMatches(replacement.pattern, relativePath)) };
}

export function suggestFileDirective(fileName: string): { pattern: string; symbol: string } | undefined {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".server.cs")) {
    return { pattern: ".Server.cs", symbol: "SERVER" };
  }
  if (lower.endsWith(".client.cs")) {
    return { pattern: ".Client.cs", symbol: "CLIENT" };
  }
  return undefined;
}

export function symbolForPattern(pattern: string): string {
  const lower = pattern.toLowerCase();
  if (lower.includes("server")) {
    return "SERVER";
  }
  if (lower.includes("client")) {
    return "CLIENT";
  }
  return "";
}

export function activeSymbols(defines: readonly string[], pass: CompilePass): Set<string> {
  const symbols = new Set(defines);
  if (pass === "server") {
    symbols.add("SERVER");
  }
  if (pass === "client") {
    symbols.add("CLIENT");
  }
  return symbols;
}

export function fileIsIncluded(wraps: readonly Replacement[], symbols: ReadonlySet<string>): boolean {
  return wraps.every((wrap) => symbols.has(wrap.symbol));
}

export function describeSymbol(symbol: string, defines: readonly string[], replacements: readonly Replacement[]): string {
  const defined = defines.includes(symbol);
  const wraps = replacements.filter((replacement) => replacement.symbol === symbol).map((replacement) => replacement.pattern);

  if (symbol === "SERVER") {
    return defined
      ? "SERVER is in DefineConstants, so it is defined for every compile, including the client. Leave it out and use a file directive or #if SERVER instead."
      : "SERVER is defined while s&box compiles the server assembly.";
  }
  if (symbol === "CLIENT") {
    return defined
      ? "CLIENT is in DefineConstants, so it is defined for every compile, including the server. Leave it out and use #if CLIENT instead."
      : "CLIENT is defined while s&box compiles the client assembly.";
  }

  const parts: string[] = [];
  parts.push(defined ? `${symbol} is in DefineConstants.` : `${symbol} is not in DefineConstants.`);
  if (wraps.length > 0) {
    parts.push(`Files ending in ${wraps.join(", ")} are wrapped in #if ${symbol}.`);
  }
  if (symbol === "SANDBOX" && !defined) {
    parts.push("Game code normally defines SANDBOX.");
  }
  if (symbol === "DEBUG") {
    parts.push("DEBUG is included by most local s&box projects and omitted from published release builds.");
  }
  return parts.join(" ");
}

export function scriptLensLabel(args: {
  pass: CompilePass;
  defines: readonly string[];
  ignoredFolder?: string;
  wraps: readonly Replacement[];
}): string {
  if (args.ignoredFolder) {
    return `S&box: folder "${args.ignoredFolder}" is not compiled`;
  }

  const wraps = args.wraps.map((wrap) => `${wrap.symbol} (${wrap.pattern})`).join(", ");
  if (args.pass !== "all" && args.wraps.length > 0) {
    const included = fileIsIncluded(args.wraps, activeSymbols(args.defines, args.pass));
    const passName = args.pass === "server" ? "server" : "client";
    return included
      ? `S&box: ${wraps} · included in the ${passName} compile`
      : `S&box: ${wraps} · excluded from the ${passName} compile`;
  }
  if (wraps) {
    return `S&box: file directive ${wraps}`;
  }
  if (args.defines.length > 0) {
    return `S&box: ${args.defines.join(", ")}`;
  }
  return "S&box: no define constants";
}

export function detectFormatting(text: string): FormattingOptions {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const match = /\r?\n(\t+| +)/.exec(text);
  if (!match) {
    return { insertSpaces: true, tabSize: 2, eol };
  }
  if (match[1].includes("\t")) {
    return { insertSpaces: false, tabSize: match[1].length, eol };
  }
  return { insertSpaces: true, tabSize: match[1].length, eol };
}

function applyProperty(text: string, propertyPath: (string | number)[], value: unknown, formatting: FormattingOptions): string {
  const edits: Edit[] = modify(text, propertyPath, value, { formattingOptions: formatting });
  return applyEdits(text, edits);
}

function prepareMetadata(text: string, project: ParsedProject): string {
  if (project.compilerFound || project.compilerPath[0] !== "Metadata") {
    return text;
  }
  const root = parse(stripBom(text).text) as Record<string, unknown> | undefined;
  if (!root || Array.isArray(root) || root.Metadata !== null) {
    return text;
  }
  return applyProperty(text, ["Metadata"], {}, detectFormatting(text));
}

function stripBom(text: string): { text: string; bom: number } {
  if (text.charCodeAt(0) === 0xfeff) {
    return { text: text.slice(1), bom: 1 };
  }
  return { text, bom: 0 };
}

function emptyProject(errors: TextSpan[]): ParsedProject {
  return {
    errors,
    compilerPath: ["Metadata", "Compiler"],
    compilerFound: false,
    title: "S&box project",
    definesRaw: undefined,
    definesAreValid: true,
    defines: [],
    assembliesAreValid: true,
    assemblies: [],
    replacementsAreValid: true,
    replacements: [],
    replacementMap: {},
    ignoreFolders: [],
    ignoreFoldersAreValid: true,
    whitelist: undefined,
    whitelistIsValid: true,
    hasDistinctAssemblyReferences: false,
  };
}

function readTitle(root: Record<string, unknown>): string {
  if (typeof root.Title === "string" && root.Title.trim()) {
    return root.Title.trim();
  }
  if (typeof root.Ident === "string" && root.Ident.trim()) {
    return root.Ident.trim();
  }
  return "S&box project";
}

function locateCompiler(root: Record<string, unknown>): { path: (string | number)[]; value: Record<string, unknown> | undefined; found: boolean } {
  const metadata = root.Metadata;
  if (isObject(metadata) && isObject(metadata.Compiler)) {
    return { path: ["Metadata", "Compiler"], value: metadata.Compiler, found: true };
  }
  if (isObject(root.Compiler)) {
    return { path: ["Compiler"], value: root.Compiler, found: true };
  }
  return { path: ["Metadata", "Compiler"], value: undefined, found: false };
}

function readDefines(compiler: Record<string, unknown> | undefined): { raw: string | undefined; valid: boolean; symbols: string[] } {
  if (!compiler || !Object.prototype.hasOwnProperty.call(compiler, "DefineConstants")) {
    return { raw: undefined, valid: true, symbols: [] };
  }
  const raw = compiler.DefineConstants;
  if (typeof raw !== "string") {
    return { raw: undefined, valid: false, symbols: [] };
  }
  return { raw, valid: true, symbols: parseDefines(raw) };
}

function readAssemblies(compiler: Record<string, unknown> | undefined): { valid: boolean; values: string[] } {
  if (!compiler || !Object.prototype.hasOwnProperty.call(compiler, "AssemblyReferences")) {
    return { valid: true, values: [] };
  }
  const raw = compiler.AssemblyReferences;
  if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== "string")) {
    return { valid: false, values: [] };
  }
  return { valid: true, values: raw };
}

function readReplacements(compiler: Record<string, unknown> | undefined): { valid: boolean; values: Replacement[]; map: Record<string, string> } {
  if (!compiler || !Object.prototype.hasOwnProperty.call(compiler, "ReplacementDirectives")) {
    return { valid: true, values: [], map: {} };
  }
  const raw = compiler.ReplacementDirectives;
  if (!isObject(raw)) {
    return { valid: false, values: [], map: {} };
  }
  const map: Record<string, string> = {};
  const values: Replacement[] = [];
  for (const [pattern, symbol] of Object.entries(raw)) {
    if (typeof symbol !== "string") {
      return { valid: false, values: [], map: {} };
    }
    map[pattern] = symbol;
    values.push({ pattern, symbol });
  }
  return { valid: true, values, map };
}

function readIgnoreFolders(compiler: Record<string, unknown> | undefined): { valid: boolean; values: string[] } {
  if (!compiler || !Object.prototype.hasOwnProperty.call(compiler, "IgnoreFolders")) {
    return { valid: true, values: [] };
  }
  const raw = compiler.IgnoreFolders;
  if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== "string")) {
    return { valid: false, values: [] };
  }
  return { valid: true, values: raw };
}

function readWhitelist(compiler: Record<string, unknown> | undefined): { valid: boolean; value: boolean | undefined } {
  if (!compiler || !Object.prototype.hasOwnProperty.call(compiler, "Whitelist")) {
    return { valid: true, value: undefined };
  }
  const raw = compiler.Whitelist;
  if (typeof raw !== "boolean") {
    return { valid: false, value: undefined };
  }
  return { valid: true, value: raw };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
