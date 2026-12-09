import { assemblySimpleName, type Replacement } from "./project";

export interface ListedSymbol {
  symbol: string;
  builtin: boolean;
}

export interface ListedDirective {
  pattern: string;
  symbol: string;
  builtin: boolean;
}

export interface ListedAssembly {
  reference: string;
  builtin: boolean;
}

export function defineEntries(definesRaw: string | undefined, defines: readonly string[]): ListedSymbol[] {
  if (definesRaw === undefined) {
    return [{ symbol: "SANDBOX", builtin: true }];
  }
  return defines.map((symbol) => ({ symbol, builtin: false }));
}

export function directiveEntries(replacements: readonly Replacement[]): ListedDirective[] {
  const items: ListedDirective[] = replacements.map((replacement) => ({
    pattern: replacement.pattern,
    symbol: replacement.symbol,
    builtin: false,
  }));
  const symbols = new Set(replacements.map((replacement) => replacement.symbol));
  if (!symbols.has("SERVER")) {
    items.push({ pattern: "", symbol: "SERVER", builtin: true });
  }
  if (!symbols.has("CLIENT")) {
    items.push({ pattern: "", symbol: "CLIENT", builtin: true });
  }
  return items;
}

export function engineAssemblyEntries(baseNames: readonly string[]): ListedAssembly[] {
  return baseNames.map((reference) => ({ reference, builtin: true }));
}

export function projectAssemblyEntries(projectAssemblies: readonly string[], baseNames: readonly string[]): ListedAssembly[] {
  return projectAssemblies
    .filter((reference) => !isEngineAssembly(reference, baseNames))
    .map((reference) => ({ reference, builtin: false }));
}

// Sandbox.* and Facepunch.* stay on the engine list even if that DLL was not in the scan.
export function isEngineAssembly(reference: string, baseNames: readonly string[]): boolean {
  const name = simpleAssemblyName(reference);
  if (name.startsWith("sandbox.") || name.startsWith("facepunch.")) {
    return true;
  }
  return baseNames.some((base) => simpleAssemblyName(base) === name);
}

function simpleAssemblyName(reference: string): string {
  return assemblySimpleName(reference).replace(/\.dll$/i, "").toLowerCase();
}
