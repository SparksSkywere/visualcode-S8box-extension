// Generated s&box projects follow the engine TFM. IntelliSense needs a host whose SDK can load it.
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export interface InstalledSdk {
  version: string;
  directory: string;
  major: number;
  hostDirectory: string;
}

export interface DotnetHost {
  directory: string;
  executable: string;
  sdks: InstalledSdk[];
}

const HOME_SKIP = new Set([
  "appdata",
  "application data",
  "cookies",
  "local settings",
  "nethood",
  "printhood",
  "recent",
  "sendto",
  "start menu",
  "templates",
  ".nuget",
  ".vscode",
  ".cursor",
  ".grok",
  "node_modules",
  "onedrive",
]);

export function readTargetFramework(csprojText: string): string | undefined {
  const match = /<TargetFramework>\s*([^<]+?)\s*<\/TargetFramework>/i.exec(csprojText);
  return match?.[1]?.trim() || undefined;
}

export function frameworkMajor(targetFramework: string): number | undefined {
  const match = /^net(\d+)(?:\.|$)/i.exec(targetFramework.trim());
  if (!match) {
    return undefined;
  }
  return Number(match[1]);
}

export function sdkChannelForFramework(targetFramework: string): string | undefined {
  const major = frameworkMajor(targetFramework);
  return major === undefined ? undefined : `${major}.0`;
}

export function userSdkInstallDirectory(): string {
  return path.join(os.homedir(), ".dotnet");
}

export function listInstalledSdks(
  exists: (candidate: string) => boolean = (candidate) => fs.existsSync(candidate),
  extraRoots: readonly string[] = [],
): InstalledSdk[] {
  return listDotnetHosts(exists, extraRoots).flatMap((host) => host.sdks);
}

export function listDotnetHosts(
  exists: (candidate: string) => boolean = (candidate) => fs.existsSync(candidate),
  extraRoots: readonly string[] = [],
): DotnetHost[] {
  const hosts = new Map<string, DotnetHost>();
  for (const directory of hostSearchRoots(extraRoots)) {
    const host = readHost(directory, exists);
    if (host) {
      hosts.set(normalizeHost(host.directory), host);
    }
  }
  return [...hosts.values()].sort((a, b) => highestHostMajor(b) - highestHostMajor(a) || a.directory.localeCompare(b.directory));
}

export function sdkSupportsFramework(sdks: readonly InstalledSdk[], targetFramework: string): boolean {
  const major = frameworkMajor(targetFramework);
  if (major === undefined) {
    return true;
  }
  return sdks.some((sdk) => sdk.major >= major);
}

export function hostSupportsFramework(host: DotnetHost | undefined, targetFramework: string): boolean {
  return !!host && sdkSupportsFramework(host.sdks, targetFramework);
}

export function highestSdkMajor(sdks: readonly InstalledSdk[]): number | undefined {
  return sdks[0]?.major;
}

export function defaultDotnetHost(
  exists: (candidate: string) => boolean = (candidate) => fs.existsSync(candidate),
): DotnetHost | undefined {
  for (const directory of pathHostDirectories()) {
    const host = readHost(directory, exists);
    if (host) {
      return host;
    }
  }
  const programFiles = process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "dotnet") : undefined;
  return programFiles ? readHost(programFiles, exists) : undefined;
}

export function hostForFramework(
  targetFramework: string,
  exists: (candidate: string) => boolean = (candidate) => fs.existsSync(candidate),
  extraRoots: readonly string[] = [],
): DotnetHost | undefined {
  const hosts = listDotnetHosts(exists, extraRoots).filter((host) => hostSupportsFramework(host, targetFramework));
  const preferred = defaultDotnetHost(exists);
  if (preferred && hostSupportsFramework(preferred, targetFramework)) {
    return preferred;
  }
  return hosts[0];
}

export function assetsHintRoots(projectDir: string): string[] {
  const roots: string[] = [];
  for (const relative of ["Code", "code", "Editor", "editor"]) {
    const assets = path.join(projectDir, relative, "obj", "project.assets.json");
    let text: string;
    try {
      text = fs.readFileSync(assets, "utf8");
    } catch {
      continue;
    }
    const match = /"runtimeIdentifierGraphPath"\s*:\s*"([^"]+)"/.exec(text);
    if (!match) {
      continue;
    }
    const graph = match[1].replace(/\\\\/g, "\\").replace(/\//g, path.sep);
    // .../sdk/11.0.101/PortableRuntimeIdentifierGraph.json → host root
    const host = path.dirname(path.dirname(path.dirname(graph)));
    if (host) {
      roots.push(host);
    }
  }
  return roots;
}

export function frameworkReferenceRoots(hostDirectory: string, targetFramework: string): string[] {
  const major = frameworkMajor(targetFramework);
  const tfm = major === undefined ? targetFramework : `net${major}.0`;
  const roots: string[] = [];
  const refPack = path.join(hostDirectory, "packs", "Microsoft.NETCore.App.Ref");
  for (const version of listDirectories(refPack)) {
    roots.push(path.join(refPack, version, "ref", tfm));
  }
  const shared = path.join(hostDirectory, "shared", "Microsoft.NETCore.App");
  for (const version of listDirectories(shared)) {
    roots.push(path.join(shared, version));
  }
  return roots.filter((root) => fs.existsSync(root));
}

function hostSearchRoots(extraRoots: readonly string[]): string[] {
  const home = os.homedir();
  const roots = [
    process.env.DOTNET_ROOT,
    process.env.DOTNET_ROOT_X64,
    process.env.DOTNET_INSTALL_DIR,
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "dotnet") : undefined,
    process.env.ProgramW6432 ? path.join(process.env.ProgramW6432, "dotnet") : undefined,
    process.env["ProgramFiles(x86)"] ? path.join(process.env["ProgramFiles(x86)"], "dotnet") : undefined,
    userSdkInstallDirectory(),
    path.join(home, "dotnet"),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Microsoft", "dotnet") : undefined,
    "/usr/share/dotnet",
    "/usr/lib/dotnet",
    "/usr/local/share/dotnet",
    "/opt/dotnet",
    ...engineDotnetRoots(),
    ...pathHostDirectories(),
    ...sidecarHostDirectories(),
    ...extraRoots,
  ];
  return [...new Set(roots.filter((root): root is string => !!root))];
}

function engineDotnetRoots(): string[] {
  const home = os.homedir();
  const programFilesX86 = process.env["ProgramFiles(x86)"];
  const engines = [
    process.env.FACEPUNCH_ENGINE,
    process.env.SBOX,
    path.join(home, "sbox"),
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "sbox") : undefined,
    programFilesX86 ? path.join(programFilesX86, "Steam", "steamapps", "common", "sbox") : undefined,
    path.join(home, ".steam", "steam", "steamapps", "common", "sbox"),
    path.join(home, ".local", "share", "Steam", "steamapps", "common", "sbox"),
  ];
  return engines
    .filter((engine): engine is string => !!engine)
    .map((engine) => path.join(engine, "bin", "dotnet"));
}

function pathHostDirectories(): string[] {
  const value = process.env.PATH ?? process.env.Path ?? "";
  const found: string[] = [];
  for (const entry of value.split(path.delimiter)) {
    const directory = entry.trim().replace(/^"|"$/g, "");
    if (!directory) {
      continue;
    }
    const executable = path.join(directory, process.platform === "win32" ? "dotnet.exe" : "dotnet");
    if (fs.existsSync(executable)) {
      found.push(directory);
    }
  }
  return found;
}

function sidecarHostDirectories(): string[] {
  const home = os.homedir();
  const found: string[] = [];
  for (const name of listDirectories(home)) {
    if (HOME_SKIP.has(name.toLowerCase()) || name.startsWith(".")) {
      continue;
    }
    const child = path.join(home, name);
    if (isHostDirectory(child)) {
      found.push(child);
    }
    for (const nested of listDirectories(child)) {
      const candidate = path.join(child, nested);
      if (isHostDirectory(candidate)) {
        found.push(candidate);
      }
    }
  }
  return found;
}

function readHost(directory: string, exists: (candidate: string) => boolean): DotnetHost | undefined {
  if (!isHostDirectory(directory, exists)) {
    return undefined;
  }
  const sdkRoot = path.join(directory, "sdk");
  const sdks: InstalledSdk[] = [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(sdkRoot);
  } catch {
    return undefined;
  }
  for (const name of names) {
    const major = sdkMajor(name);
    if (major === undefined) {
      continue;
    }
    const sdkDirectory = path.join(sdkRoot, name);
    if (!exists(sdkDirectory)) {
      continue;
    }
    sdks.push({ version: name, directory: sdkDirectory, major, hostDirectory: directory });
  }
  if (sdks.length === 0) {
    return undefined;
  }
  sdks.sort((a, b) => b.major - a.major || b.version.localeCompare(a.version));
  return {
    directory,
    executable: path.join(directory, process.platform === "win32" ? "dotnet.exe" : "dotnet"),
    sdks,
  };
}

function isHostDirectory(directory: string, exists: (candidate: string) => boolean = (candidate) => fs.existsSync(candidate)): boolean {
  const executable = path.join(directory, process.platform === "win32" ? "dotnet.exe" : "dotnet");
  return exists(executable) && exists(path.join(directory, "sdk"));
}

function highestHostMajor(host: DotnetHost): number {
  return host.sdks[0]?.major ?? 0;
}

function listDirectories(directory: string): string[] {
  try {
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function normalizeHost(directory: string): string {
  return path.resolve(directory).toLowerCase();
}

function sdkMajor(version: string): number | undefined {
  const match = /^(\d+)\./.exec(version);
  if (!match) {
    return undefined;
  }
  return Number(match[1]);
}
