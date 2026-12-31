// s&box libraries live in Libraries/ (and older Library/) beside the .sbproj.
// A folder is compiled only when it contains exactly one project file.
import * as fs from "fs";
import * as path from "path";

export const LIBRARY_FOLDER_NAMES = ["Libraries", "Library"] as const;

export type LibraryStatus = "ready" | "missing-project" | "multiple-projects";

export interface DiscoveredLibrary {
  name: string;
  directory: string;
  rootName: string;
  projectFiles: string[];
  sourceFiles: string[];
  editorFiles: string[];
  status: LibraryStatus;
}

export function discoverLibraries(projectDir: string): DiscoveredLibrary[] {
  const found: DiscoveredLibrary[] = [];
  for (const rootName of LIBRARY_FOLDER_NAMES) {
    const root = path.join(projectDir, rootName);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) {
        continue;
      }
      found.push(readLibrary(path.join(root, entry.name), entry.name, rootName));
    }
  }
  found.sort((a, b) => a.name.localeCompare(b.name) || a.directory.localeCompare(b.directory));
  return found;
}

const NAMESPACE = /^\s*namespace\s+([A-Za-z_][\w.]*)/gm;
const namespaceCache = new Map<string, { stamp: string; names: string[] }>();

export function libraryNamespaces(library: DiscoveredLibrary): string[] {
  const files = [...library.sourceFiles, ...library.editorFiles];
  const stamp = files.map((file) => {
    try {
      const stat = fs.statSync(file);
      return `${file}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
    } catch {
      return `${file}:0`;
    }
  }).join("|");
  const cached = namespaceCache.get(library.directory);
  if (cached && cached.stamp === stamp) {
    return cached.names;
  }
  const found = new Set<string>([library.name]);
  for (const file of files) {
    let text: string;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    NAMESPACE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = NAMESPACE.exec(text))) {
      if (match[1]) {
        found.add(match[1]);
      }
    }
  }
  const names = [...found];
  namespaceCache.set(library.directory, { stamp, names });
  return names;
}

export function librariesForFile(
  libraries: readonly DiscoveredLibrary[],
  usings: readonly string[],
  filePath: string,
): DiscoveredLibrary[] {
  const resolved = path.resolve(filePath).toLowerCase();
  return libraries.filter((library) => {
    const directory = path.resolve(library.directory).toLowerCase();
    if (resolved === directory || resolved.startsWith(directory + path.sep)) {
      return true;
    }
    const namespaces = libraryNamespaces(library);
    return usings.some((usingName) => namespaces.some((namespaceName) => usingName === namespaceName || usingName.startsWith(`${namespaceName}.`)));
  });
}

export function libraryCompileItems(
  csprojDirectory: string,
  libraries: readonly { name: string; directory: string; files: readonly string[] }[],
  existingNames: ReadonlySet<string>,
): { include: string; link: string }[] {
  const items: { include: string; link: string }[] = [];
  for (const library of libraries) {
    for (const file of library.files) {
      if (existingNames.has(path.basename(file).toLowerCase())) {
        continue;
      }
      const relative = path.relative(csprojDirectory, file).replace(/\\/g, "/");
      const inside = path.relative(library.directory, file).replace(/\\/g, "/");
      items.push({
        include: relative,
        link: `Libraries/${library.name}/${inside}`,
      });
    }
  }
  return items;
}

export function librarySourceRoots(libraryDir: string): { game: string[]; editor: string[] } {
  const game: string[] = [];
  const editor: string[] = [];
  const code = existingDirectory(libraryDir, ["Code", "code"]);
  const editorDir = existingDirectory(libraryDir, ["Editor", "editor"]);
  if (code) {
    game.push(code);
  } else {
    game.push(libraryDir);
  }
  if (editorDir) {
    editor.push(editorDir);
  }
  return { game, editor };
}

function readLibrary(directory: string, name: string, rootName: string): DiscoveredLibrary {
  const projectFiles = listProjectFiles(directory);
  const roots = librarySourceRoots(directory);
  return {
    name,
    directory,
    rootName,
    projectFiles,
    sourceFiles: collectSources(roots.game, roots.editor),
    editorFiles: collectSources(roots.editor, []),
    status: projectFiles.length === 1 ? "ready" : projectFiles.length === 0 ? "missing-project" : "multiple-projects",
  };
}

function listProjectFiles(directory: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(directory);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.toLowerCase() === ".sbproj" || name.toLowerCase().endsWith(".sbproj"))
    .map((name) => path.join(directory, name))
    .sort((a, b) => a.localeCompare(b));
}

function collectSources(roots: readonly string[], skipDirectories: readonly string[]): string[] {
  const skip = new Set(skipDirectories.map((directory) => path.resolve(directory).toLowerCase()));
  const files: string[] = [];
  for (const root of roots) {
    walkSources(root, skip, files);
  }
  files.sort((a, b) => a.localeCompare(b));
  return files;
}

function walkSources(directory: string, skip: ReadonlySet<string>, files: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const lower = entry.name.toLowerCase();
      if (lower === "obj" || lower === "bin" || lower === "assets" || lower.startsWith(".")) {
        continue;
      }
      if (skip.has(path.resolve(full).toLowerCase())) {
        continue;
      }
      walkSources(full, skip, files);
      continue;
    }
    if (entry.isFile() && /\.(cs|razor)$/i.test(entry.name)) {
      files.push(full);
    }
  }
}

function existingDirectory(parent: string, names: readonly string[]): string | undefined {
  for (const name of names) {
    const candidate = path.join(parent, name);
    try {
      if (fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {
      // Try the next folder name.
    }
  }
  return undefined;
}
