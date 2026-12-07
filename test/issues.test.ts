import assert from "node:assert/strict";
import test from "node:test";
import { analyzeProject } from "../src/lib/issues";

const project = `{
  "Title": "Example",
  "Metadata": {
    "Compiler": {
      "DefineConstants": "SANDBOX;SERVER;SANDBOX",
      "Whitelist": true,
      "AssemblyReferences": ["Npgsql.dll", "Sandbox.Menu", "Npgsql.dll"],
      "ReplacementDirectives": {
        ".Server.cs": "SERVER",
        "*.cs": "CLIENT",
        ".Custom.cs": "MY_MOD"
      },
      "DistinctAssemblyReferences": []
    }
  }
}
`;

test("reports directive and assembly reference problems", () => {
  const { issues } = analyzeProject(project, "C:/game", "C:/sbox/bin/managed", (candidate) => candidate.replace(/\\/g, "/").endsWith("Sandbox.Menu.dll"));
  const codes = issues.map((issue) => issue.code);
  assert.ok(codes.includes("define-pass-symbol"));
  assert.ok(codes.includes("define-duplicate"));
  assert.ok(codes.includes("assembly-extension"));
  assert.ok(codes.includes("assembly-duplicate"));
  assert.ok(codes.includes("assembly-whitelist"));
  assert.ok(codes.includes("assembly-missing"));
  assert.ok(codes.includes("replacement-pattern"));
  assert.ok(codes.includes("replacement-undefined"));
  assert.ok(codes.includes("distinct-ignored"));

  const server = issues.find((issue) => issue.code === "define-pass-symbol");
  assert.ok(server);
  assert.equal(project.slice(server.offset, server.offset + server.length), "SERVER");

  const duplicateDefine = issues.find((issue) => issue.code === "define-duplicate");
  assert.ok(duplicateDefine);
  assert.equal(project.slice(duplicateDefine.offset, duplicateDefine.offset + duplicateDefine.length), "SANDBOX");
});

test("allows external assemblies when the whitelist is off", () => {
  const text = project.replace("\"Whitelist\": true", "\"Whitelist\": false");
  const { issues } = analyzeProject(text, "C:/game", undefined, () => false);
  assert.equal(issues.some((issue) => issue.code === "assembly-whitelist"), false);
});
