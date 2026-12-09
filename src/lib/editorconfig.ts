export const NAMESPACE_MARKER = "s8box: namespace folder match";

// Appends an IDE0130 suppression. Returns undefined when the marker is already present.
export function withNamespaceFolderSuppression(existing: string | undefined): string | undefined {
  if (existing?.includes(NAMESPACE_MARKER)) {
    return undefined;
  }

  const eol = !existing || existing.includes("\r\n") ? "\r\n" : "\n";
  const block = [
    `# ${NAMESPACE_MARKER}`,
    "# RootNamespace is Sandbox, so IDE0130 is off.",
    "[*.{cs,razor}]",
    "dotnet_style_namespace_match_folder = false:none",
    "dotnet_diagnostic.IDE0130.severity = none",
    "",
  ].join(eol);

  if (!existing || existing.trim().length === 0) {
    return `root = true${eol}${eol}${block}`;
  }

  const base = existing.endsWith("\n") ? existing : `${existing}${eol}`;
  return `${base}${eol}${block}`;
}
