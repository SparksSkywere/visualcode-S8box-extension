// Defines, file directives, and assembly references the compiler would reject.
import { findNodeAtLocation, type Node, parseTree } from "jsonc-parser";
import {
  assemblySimpleName,
  checkAssembly,
  type AssemblyCheck,
  isPassSymbol,
  isPathReference,
  isValidSymbol,
  type ParsedProject,
  parseProject,
  whitelistAllows,
} from "./project";

export interface ProjectIssue {
  message: string;
  severity: "error" | "warning" | "information";
  code: string;
  offset: number;
  length: number;
}

export function analyzeProject(
  text: string,
  projectDir: string,
  managedDir: string | undefined,
  exists: (candidate: string) => boolean,
): { project: ParsedProject; issues: ProjectIssue[] } {
  const project = parseProject(text);
  if (project.errors.length > 0) {
    return {
      project,
      issues: project.errors.map((error) => ({
        message: error.message,
        severity: "error",
        code: "invalid-json",
        offset: error.offset,
        length: error.length,
      })),
    };
  }

  const tree = parseTree(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  const issues: ProjectIssue[] = [];
  const at = (jsonPath: (string | number)[], span: "property" | "value" = "property"): { offset: number; length: number } =>
    locate(text, tree, jsonPath, span);

  if (!project.definesAreValid) {
    issues.push(issue("DefineConstants must be a semicolon-separated string.", "error", "define-type", at([...project.compilerPath, "DefineConstants"])));
  } else {
    const counts = new Map<string, number>();
    for (const symbol of project.defines) {
      const occurrence = counts.get(symbol) ?? 0;
      counts.set(symbol, occurrence + 1);
      const token = defineTokenSpan(text, tree, project.compilerPath, symbol, occurrence) ?? at([...project.compilerPath, "DefineConstants"], "value");
      if (!isValidSymbol(symbol)) {
        issues.push(issue(`'${symbol}' is not a preprocessor symbol.`, "error", "define-invalid", token));
      } else if (occurrence > 0) {
        issues.push(issue(`'${symbol}' is already defined.`, "warning", "define-duplicate", token));
      } else if (isPassSymbol(symbol)) {
        issues.push(issue(
          `${symbol} is already defined by the compiler for that compile pass. Keeping it in DefineConstants turns the ${symbol === "SERVER" ? "client" : "server"} branch on as well.`,
          "warning",
          "define-pass-symbol",
          token,
        ));
      }
    }
  }

  if (!project.assembliesAreValid) {
    issues.push(issue("AssemblyReferences must be an array of assembly names.", "error", "assembly-type", at([...project.compilerPath, "AssemblyReferences"])));
  } else {
    const seen = new Set<string>();
    project.assemblies.forEach((reference, index) => {
      const element = at([...project.compilerPath, "AssemblyReferences", index], "value");
      const key = reference.trim().toLowerCase();
      if (!reference.trim()) {
        issues.push(issue("Assembly reference is empty.", "error", "assembly-empty", element));
        return;
      }
      if (/\.dll$/i.test(reference.trim())) {
        issues.push(issue("Drop the .dll extension. s&box stores the assembly name or path without it.", "warning", "assembly-extension", element));
      }
      if (seen.has(key)) {
        issues.push(issue(`'${reference}' is already referenced.`, "warning", "assembly-duplicate", element));
      }
      seen.add(key);

      const normalized = reference.replace(/\.dll$/i, "");
      if (project.whitelist !== false && !whitelistAllows(normalized)) {
        const name = assemblySimpleName(normalized);
        issues.push(issue(
          `${name} is ignored while the whitelist is on. Only Sandbox.* and Facepunch.* assemblies are allowed, unless Compiler.Whitelist is false.`,
          "warning",
          "assembly-whitelist",
          element,
        ));
      }

      const status: AssemblyCheck = checkAssembly(normalized, projectDir, managedDir, exists);
      if (status === "missing") {
        issues.push(issue(
          isPathReferenceMissingMessage(reference),
          "warning",
          "assembly-missing",
          element,
        ));
      }
    });
  }

  if (!project.replacementsAreValid) {
    issues.push(issue("ReplacementDirectives must be an object of filename suffixes to symbols.", "error", "replacement-type", at([...project.compilerPath, "ReplacementDirectives"])));
  } else {
    for (const replacement of project.replacements) {
      const element = at([...project.compilerPath, "ReplacementDirectives", replacement.pattern], "property");
      if (!replacement.pattern.trim()) {
        issues.push(issue("File directive pattern is empty.", "error", "replacement-pattern", element));
      } else if (/[*?]/.test(replacement.pattern)) {
        issues.push(issue(
          `File directives are filename suffixes such as .Server.cs. '${replacement.pattern}' is not a suffix the compiler matches.`,
          "warning",
          "replacement-pattern",
          element,
        ));
      } else if (isBroadSuffix(replacement.pattern)) {
        issues.push(issue(
          `'${replacement.pattern}' wraps every matching source file. Use a longer suffix such as .Server.cs.`,
          "warning",
          "replacement-broad",
          element,
        ));
      }

      if (!isValidSymbol(replacement.symbol)) {
        issues.push(issue(`'${replacement.symbol}' is not a preprocessor symbol.`, "error", "replacement-symbol", element));
      } else if (!isPassSymbol(replacement.symbol) && !project.defines.includes(replacement.symbol)) {
        issues.push(issue(
          `${replacement.symbol} is not in DefineConstants and is not a SERVER or CLIENT pass symbol, so these files are left out of every compile.`,
          "warning",
          "replacement-undefined",
          element,
        ));
      }
    }
  }

  if (!project.ignoreFoldersAreValid) {
    issues.push(issue("IgnoreFolders must be an array of folder names.", "warning", "ignore-type", at([...project.compilerPath, "IgnoreFolders"])));
  }
  if (!project.whitelistIsValid) {
    issues.push(issue("Whitelist must be true or false.", "warning", "whitelist-type", at([...project.compilerPath, "Whitelist"])));
  }
  if (project.hasDistinctAssemblyReferences) {
    issues.push(issue(
      "DistinctAssemblyReferences is computed by the compiler. Edit AssemblyReferences instead.",
      "information",
      "distinct-ignored",
      at([...project.compilerPath, "DistinctAssemblyReferences"]),
    ));
  }

  return { project, issues };
}

function issue(message: string, severity: ProjectIssue["severity"], code: string, span: { offset: number; length: number }): ProjectIssue {
  return { message, severity, code, offset: span.offset, length: span.length };
}

function isBroadSuffix(pattern: string): boolean {
  const value = pattern.replace(/\\/g, "/").toLowerCase();
  return value === ".cs" || value === ".razor" || value === "cs" || value === "razor";
}

function isPathReferenceMissingMessage(reference: string): string {
  const normalized = reference.replace(/\.dll$/i, "");
  return isPathReference(normalized)
    ? `Cannot find '${normalized}.dll' next to the project.`
    : `Cannot find '${assemblySimpleName(normalized)}.dll' in the managed assemblies folder.`;
}

function locate(text: string, tree: Node | undefined, jsonPath: (string | number)[], span: "property" | "value"): { offset: number; length: number } {
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (!tree) {
    return { offset: 0, length: Math.max(text.length, 1) };
  }
  const node = findNodeAtLocation(tree, jsonPath);
  if (!node) {
    return { offset: 0, length: Math.max(stripBomLength(text), 1) };
  }
  const target = span === "property" && node.parent?.type === "property" ? node.parent : node;
  return { offset: target.offset + bom, length: Math.max(target.length, 1) };
}

function defineTokenSpan(
  text: string,
  tree: Node | undefined,
  compilerPath: (string | number)[],
  symbol: string,
  occurrence: number,
): { offset: number; length: number } | undefined {
  if (!tree) {
    return undefined;
  }
  const node = findNodeAtLocation(tree, [...compilerPath, "DefineConstants"]);
  if (!node) {
    return undefined;
  }
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const start = node.offset + bom;
  if (text[start] !== "\"") {
    return undefined;
  }
  const raw = text.slice(start + 1, start + node.length - 1);
  const token = indexOfDefineToken(raw, symbol, occurrence);
  if (token === undefined) {
    return undefined;
  }
  return { offset: start + 1 + token, length: symbol.length };
}

function indexOfDefineToken(raw: string, symbol: string, occurrence: number): number | undefined {
  let seen = 0;
  let search = 0;
  while (search <= raw.length) {
    const index = raw.indexOf(symbol, search);
    if (index === -1) {
      return undefined;
    }
    const before = index === 0 ? ";" : raw[index - 1];
    const afterIndex = index + symbol.length;
    const after = afterIndex >= raw.length ? ";" : raw[afterIndex];
    const boundaryBefore = before === ";" || before === " " || before === "\t";
    const boundaryAfter = after === ";" || after === " " || after === "\t";
    if (boundaryBefore && boundaryAfter) {
      if (seen === occurrence) {
        return index;
      }
      seen++;
    }
    search = index + Math.max(symbol.length, 1);
  }
  return undefined;
}

function stripBomLength(text: string): number {
  return text.charCodeAt(0) === 0xfeff ? text.length - 1 : text.length;
}
