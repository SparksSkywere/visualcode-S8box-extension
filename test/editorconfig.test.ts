import assert from "node:assert/strict";
import test from "node:test";
import { withNamespaceFolderSuppression } from "../src/lib/editorconfig";

test("a missing editorconfig is created with the namespace diagnostic off", () => {
  const created = withNamespaceFolderSuppression(undefined);
  assert.ok(created);
  assert.match(created, /^root = true\r\n/);
  assert.match(created, /dotnet_diagnostic\.IDE0130\.severity = none/);
  assert.equal(withNamespaceFolderSuppression(created), undefined);
});

test("an existing editorconfig keeps its line endings and is not rewritten", () => {
  const existing = "root = true\r\n\r\n[*.cs]\r\nindent_size = 4\r\n";
  const once = withNamespaceFolderSuppression(existing);
  assert.ok(once);
  assert.match(once, /indent_size = 4\r\n\r\n# s8box: namespace folder match/);
  assert.equal(once.includes("\n") && !once.includes("\r\n"), false);
  assert.equal(withNamespaceFolderSuppression(once), undefined);
});

test("lf files stay lf", () => {
  const once = withNamespaceFolderSuppression("root = true\n");
  assert.ok(once);
  assert.equal(once.includes("\r\n"), false);
  assert.match(once, /dotnet_style_namespace_match_folder = false:none\n/);
});
