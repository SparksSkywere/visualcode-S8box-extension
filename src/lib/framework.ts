// Maps a using namespace to a framework assembly when the project host cannot load the TFM.
import * as fs from "fs";
import * as path from "path";

export interface FrameworkReference {
  include: string;
  hintPath: string;
}

export function frameworkReferencesForUsings(
  usings: readonly string[],
  searchRoots: readonly string[],
): FrameworkReference[] {
  const found = new Map<string, FrameworkReference>();
  for (const name of usings) {
    if (!name.startsWith("System.") && name !== "System") {
      continue;
    }
    const assembly = findFrameworkAssembly(name, searchRoots);
    if (!assembly) {
      continue;
    }
    found.set(assembly.include.toLowerCase(), assembly);
  }
  return [...found.values()].sort((a, b) => a.include.localeCompare(b.include));
}

export function findFrameworkAssembly(namespaceName: string, searchRoots: readonly string[]): FrameworkReference | undefined {
  const parts = namespaceName.split(".").filter((part) => part.length > 0);
  while (parts.length > 0) {
    const include = parts.join(".");
    for (const root of searchRoots) {
      const hintPath = path.join(root, `${include}.dll`);
      if (fs.existsSync(hintPath)) {
        return { include, hintPath: hintPath.replace(/\\/g, "/") };
      }
    }
    parts.pop();
  }
  return undefined;
}
