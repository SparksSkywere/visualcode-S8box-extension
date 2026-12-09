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
): string {
  const eol = xml.includes("\r\n") ? "\r\n" : "\n";
  let next = xml.replace(/<DefineConstants>([^<]*)<\/DefineConstants>/g, (full, inner: string) => {
    if (!String(inner).includes("SANDBOX")) {
      return full;
    }
    return `<DefineConstants>${mergeDefines(String(inner), defines, pass)}</DefineConstants>`;
  });

  const indent = detectXmlIndent(next);
  const block = references.length === 0 ? "" : renderReferenceBlock(references, indent, eol);
  const region = /[ \t]*<!-- s8box:references -->[\s\S]*?<!-- \/s8box:references -->[ \t]*\r?\n?/;
  if (region.test(next)) {
    next = next.replace(region, block ? `${block}${eol}` : "");
    return next;
  }
  if (!block) {
    return next;
  }
  const close = next.lastIndexOf("</Project>");
  if (close === -1) {
    return next;
  }
  const prefix = next.slice(0, close).replace(/\s*$/, "");
  return `${prefix}${eol}${block}${eol}${next.slice(close)}`;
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
