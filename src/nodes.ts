// Engine assemblies are one shared list, not a row on each project.
export const ENGINE_NODE_URI = "s8box:engine";

export type ProjectNode =
  | { kind: "project"; uri: string }
  | { kind: "defineGroup"; uri: string }
  | { kind: "define"; uri: string; symbol: string; builtin?: boolean }
  | { kind: "assemblyGroup"; uri: string }
  | { kind: "libraryGroup"; uri: string }
  | { kind: "library"; uri: string; name: string; directory: string; status: string }
  | { kind: "engineGroup"; uri: string }
  | { kind: "assembly"; uri: string; reference: string; builtin?: boolean }
  | { kind: "replacementGroup"; uri: string }
  | { kind: "replacement"; uri: string; pattern: string; symbol: string; builtin?: boolean };

export function isProjectNode(value: unknown): value is ProjectNode {
  if (!value || typeof value !== "object" || !("kind" in value) || !("uri" in value)) {
    return false;
  }
  const kind = (value as { kind: unknown }).kind;
  return kind === "project"
    || kind === "defineGroup"
    || kind === "define"
    || kind === "assemblyGroup"
    || kind === "libraryGroup"
    || kind === "library"
    || kind === "engineGroup"
    || kind === "assembly"
    || kind === "replacementGroup"
    || kind === "replacement";
}
