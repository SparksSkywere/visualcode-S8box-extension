// Patches a generated .csproj for one compile pass.
// DefineConstants changes only when it already contains SANDBOX. References go in a marked ItemGroup.
import * as path from "path";
import {
  type CompilePass,
  assemblySimpleName,
  formatDefines,
  isPathReference,
  parseDefines,
} from "./project";

export interface IntelliSenseReference {
  include: string;
  hintPath?: string;
}

const REGION_START = "<!-- s8box:references -->";
const REGION_END = "<!-- /s8box:references -->";
const LIBRARY_START = "<!-- s8box:libraries -->";
const LIBRARY_END = "<!-- /s8box:libraries -->";
const FRAMEWORK_START = "<!-- s8box:framework -->";
const FRAMEWORK_END = "<!-- /s8box:framework -->";

export interface IntelliSenseCompile {
  include: string;
  link?: string;
}

export function intelliSenseReference(reference: string, projectDir: string, managedDir: string | undefined): IntelliSenseReference {
  const include = assemblySimpleName(reference);
  if (isPathReference(reference)) {
    const absolute = path.isAbsolute(reference) ? reference : path.resolve(projectDir, reference);
    return { include, hintPath: `${absolute.replace(/\\/g, "/")}.dll` };
  }
  if (managedDir) {
    return { include, hintPath: path.join(managedDir, `${include}.dll`).replace(/\\/g, "/") };
  }
  return { include };
}

export function syncCsprojText(
  xml: string,
  defines: readonly string[],
  pass: CompilePass,
  references: readonly IntelliSenseReference[],
  libraries: readonly IntelliSenseCompile[] = [],
): string {
  const eol = xml.includes("\r\n") ? "\r\n" : "\n";
  let next = xml.replace(/<DefineConstants>([^<]*)<\/DefineConstants>/g, (full, inner: string) => {
    if (!String(inner).includes("SANDBOX")) {
      return full;
    }
    return `<DefineConstants>${mergeDefines(String(inner), defines, pass)}</DefineConstants>`;
  });

  const indent = detectXmlIndent(next);
  next = replaceRegion(next, REGION_START, REGION_END, references.length === 0 ? "" : renderReferenceBlock(references, indent, eol), eol);
  return replaceRegion(next, LIBRARY_START, LIBRARY_END, libraries.length === 0 ? "" : renderLibraryBlock(libraries, indent, eol), eol);
}

export function syncLibrarySourcesText(xml: string, libraries: readonly IntelliSenseCompile[]): string {
  const eol = xml.includes("\r\n") ? "\r\n" : "\n";
  const indent = detectXmlIndent(xml);
  return replaceRegion(xml, LIBRARY_START, LIBRARY_END, libraries.length === 0 ? "" : renderLibraryBlock(libraries, indent, eol), eol);
}

export function syncFrameworkReferencesText(xml: string, references: readonly IntelliSenseReference[]): string {
  const eol = xml.includes("\r\n") ? "\r\n" : "\n";
  const indent = detectXmlIndent(xml);
  return replaceRegion(xml, FRAMEWORK_START, FRAMEWORK_END, references.length === 0 ? "" : renderFrameworkBlock(references, indent, eol), eol);
}

export function mergeDefines(existing: string, defines: readonly string[], pass: CompilePass): string {
  const symbols = parseDefines(existing).filter((symbol) => symbol !== "SERVER" && symbol !== "CLIENT");
  for (const symbol of defines) {
    if (symbol === "SERVER" || symbol === "CLIENT") {
      continue;
    }
    if (!symbols.includes(symbol)) {
      symbols.push(symbol);
    }
  }
  if (pass === "server") {
    symbols.push("SERVER");
  } else if (pass === "client") {
    symbols.push("CLIENT");
  }
  return formatDefines(symbols, false);
}

function replaceRegion(xml: string, start: string, end: string, block: string, eol: string): string {
  const escapedStart = start.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedEnd = end.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const region = new RegExp(`[ \\t]*${escapedStart}[\\s\\S]*?${escapedEnd}[ \\t]*\\r?\\n?`);
  if (region.test(xml)) {
    return xml.replace(region, block ? `${block}${eol}` : "");
  }
  if (!block) {
    return xml;
  }
  const close = xml.lastIndexOf("</Project>");
  if (close === -1) {
    return xml;
  }
  const prefix = xml.slice(0, close).replace(/\s*$/, "");
  return `${prefix}${eol}${block}${eol}${xml.slice(close)}`;
}

function renderLibraryBlock(libraries: readonly IntelliSenseCompile[], indent: string, eol: string): string {
  const lines = [
    `${indent}${LIBRARY_START}`,
    `${indent}<ItemGroup>`,
  ];
  for (const library of libraries) {
    if (!library.link) {
      lines.push(`${indent}${indent}<Compile Include="${escapeXml(library.include)}" />`);
      continue;
    }
    lines.push(`${indent}${indent}<Compile Include="${escapeXml(library.include)}">`);
    lines.push(`${indent}${indent}${indent}<Link>${escapeXml(library.link)}</Link>`);
    lines.push(`${indent}${indent}</Compile>`);
  }
  lines.push(`${indent}</ItemGroup>`);
  lines.push(`${indent}${LIBRARY_END}`);
  return lines.join(eol);
}

function renderFrameworkBlock(references: readonly IntelliSenseReference[], indent: string, eol: string): string {
  const lines = [
    `${indent}${FRAMEWORK_START}`,
    `${indent}<ItemGroup>`,
  ];
  for (const reference of references) {
    if (!reference.hintPath) {
      lines.push(`${indent}${indent}<Reference Include="${escapeXml(reference.include)}" />`);
      continue;
    }
    lines.push(`${indent}${indent}<Reference Include="${escapeXml(reference.include)}">`);
    lines.push(`${indent}${indent}${indent}<HintPath>${escapeXml(reference.hintPath)}</HintPath>`);
    lines.push(`${indent}${indent}</Reference>`);
  }
  lines.push(`${indent}</ItemGroup>`);
  lines.push(`${indent}${FRAMEWORK_END}`);
  return lines.join(eol);
}

function renderReferenceBlock(references: readonly IntelliSenseReference[], indent: string, eol: string): string {
  const lines = [
    `${indent}${REGION_START}`,
    `${indent}<ItemGroup>`,
  ];
  for (const reference of references) {
    if (!reference.hintPath) {
      lines.push(`${indent}${indent}<Reference Include="${escapeXml(reference.include)}" />`);
      continue;
    }
    lines.push(`${indent}${indent}<Reference Include="${escapeXml(reference.include)}">`);
    lines.push(`${indent}${indent}${indent}<HintPath>${escapeXml(reference.hintPath)}</HintPath>`);
    lines.push(`${indent}${indent}</Reference>`);
  }
  lines.push(`${indent}</ItemGroup>`);
  lines.push(`${indent}${REGION_END}`);
  return lines.join(eol);
}

function detectXmlIndent(xml: string): string {
  const match = /\r?\n(\t+| +)</.exec(xml);
  return match ? match[1] : "  ";
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
