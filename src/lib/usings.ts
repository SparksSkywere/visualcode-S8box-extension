// Reads using directives from the file that is currently open.
const USING = /^\s*(?:global\s+)?using\s+(?:static\s+)?(?:[A-Za-z_][\w]*\s*=\s*)?([A-Za-z_][\w.]*)\s*;/gm;

export function parseUsings(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  USING.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = USING.exec(text))) {
    const name = match[1];
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    found.push(name);
  }
  return found;
}
