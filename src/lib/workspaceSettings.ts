// Merges keys into a folder's .vscode/settings.json without dropping existing entries.
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";

export function hostEnvironment(current: Record<string, string>, hostDirectory: string): Record<string, string> {
  const next = { ...current };
  delete next.Path;
  delete next.PATH;
  next.DOTNET_ROOT = hostDirectory;
  next.DOTNET_ROOT_X64 = hostDirectory;
  return next;
}

export function mergeWorkspaceSettings(existing: string | undefined, patch: Record<string, unknown>): string {
  let text = existing && existing.trim() ? existing : "{\n}\n";
  const errors: ParseError[] = [];
  const root = parse(text, errors, { allowTrailingComma: true });
  if (errors.length > 0 || root === undefined || root === null || typeof root !== "object" || Array.isArray(root)) {
    text = "{\n}\n";
  }
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  for (const [key, value] of Object.entries(patch)) {
    const edits = modify(text, [key], value, {
      formattingOptions: { insertSpaces: true, tabSize: 2, eol },
    });
    text = applyEdits(text, edits);
  }
  return text.endsWith(eol) ? text : `${text}${eol}`;
}
