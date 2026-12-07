export type ProjectNode =
  | { kind: "project"; uri: string }
  | { kind: "defineGroup"; uri: string }
  | { kind: "define"; uri: string; symbol: string }
  | { kind: "assemblyGroup"; uri: string }
  | { kind: "assembly"; uri: string; reference: string }
  | { kind: "replacementGroup"; uri: string }
  | { kind: "replacement"; uri: string; pattern: string; symbol: string };

export function isProjectNode(value: unknown): value is ProjectNode {
  if (!value || typeof value !== "object" || !("kind" in value) || !("uri" in value)) {
    return false;
  }
  const kind = (value as { kind: unknown }).kind;
  return kind === "project"
    || kind === "defineGroup"
    || kind === "define"
    || kind === "assemblyGroup"
    || kind === "assembly"
    || kind === "replacementGroup"
    || kind === "replacement";
}
