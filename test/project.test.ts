import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  assemblyCandidates,
  checkAssembly,
  matchingReplacements,
  normalizeAssemblyReference,
  parseProject,
  patternMatches,
  scriptLensLabel,
  transformCompiler,
  whitelistAllows,
} from "../src/lib/project";

const game = `{
  "Title": "Example",
  "Type": "game",
  "Metadata": {
    "Compiler": {
      "RootNamespace": "Sandbox",
      "DefineConstants": "SANDBOX;ADDON;DEBUG",
      "AssemblyReferences": [],
      "ReplacementDirectives": {
        ".Server.cs": "SERVER"
      },
      "IgnoreFolders": ["editor", "unittest"]
    },
    "StartupScene": "scenes/menu.scene"
  }
}
`;

test("parses compiler settings from Metadata", () => {
  const project = parseProject(game);
  assert.equal(project.title, "Example");
  assert.deepEqual(project.defines, ["SANDBOX", "ADDON", "DEBUG"]);
  assert.deepEqual(project.replacements, [{ pattern: ".Server.cs", symbol: "SERVER" }]);
  assert.deepEqual(project.ignoreFolders, ["editor", "unittest"]);
  assert.equal(project.compilerPath.join("."), "Metadata.Compiler");
});

test("reads a compiler block at the root", () => {
  const project = parseProject(`{ "Compiler": { "DefineConstants": "SANDBOX" } }`);
  assert.deepEqual(project.compilerPath, ["Compiler"]);
  assert.deepEqual(project.defines, ["SANDBOX"]);
});

test("edits defines and assembly references without dropping other fields", () => {
  const next = transformCompiler(game, (draft) => {
    draft.definesRaw = "SANDBOX;ADDON;DEBUG;EXTRA";
    draft.assemblies = ["C:/libs/Foo"];
  });
  assert.match(next, /"DefineConstants": "SANDBOX;ADDON;DEBUG;EXTRA"/);
  assert.match(next, /"C:\/libs\/Foo"/);
  assert.match(next, /"StartupScene": "scenes\/menu\.scene"/);
  assert.match(next, /"\.Server\.cs": "SERVER"/);
  const parsed = parseProject(next);
  assert.deepEqual(parsed.assemblies, ["C:/libs/Foo"]);
  assert.deepEqual(parsed.defines, ["SANDBOX", "ADDON", "DEBUG", "EXTRA"]);
});

test("creates compiler settings when Metadata is null", () => {
  const next = transformCompiler(`{ "Title": "New", "Metadata": null }`, (draft) => {
    draft.definesRaw = "SANDBOX";
  });
  const parsed = parseProject(next);
  assert.equal(parsed.title, "New");
  assert.deepEqual(parsed.defines, ["SANDBOX"]);
});

test("assembly names drop the dll extension and use forward slashes", () => {
  assert.equal(normalizeAssemblyReference("C:\\libs\\Foo.dll"), "C:/libs/Foo");
  assert.equal(normalizeAssemblyReference("Sandbox.Menu"), "Sandbox.Menu");
  assert.equal(whitelistAllows("Sandbox.Menu"), true);
  assert.equal(whitelistAllows("C:/libs/Npgsql"), false);
});

test("path references are checked beside the project and names in the managed folder", () => {
  const managed = assemblyCandidates("Sandbox.Menu", "C:/game", "C:/sbox/bin/managed");
  assert.equal(managed?.some((candidate) => candidate.replace(/\\/g, "/").endsWith("sbox/bin/managed/Sandbox.Menu.dll")), true);
  assert.equal(checkAssembly("libs/Foo", "C:/game", undefined, (candidate) => candidate.replace(/\\/g, "/").endsWith("libs/Foo.dll")), "found");
  assert.equal(checkAssembly("Missing", "C:/game", undefined, () => false), "unchecked");
});

test("file directives match suffixes and skip ignored folders", () => {
  assert.equal(patternMatches(".Server.cs", "Code/Player.Server.cs"), true);
  assert.equal(patternMatches(".Server.cs", "Code/Player.Client.cs"), false);
  assert.equal(patternMatches(".server.cs", "Player.Server.cs"), true);
  const match = matchingReplacements("editor/Tool.cs", [{ pattern: ".cs", symbol: "SERVER" }], ["editor"]);
  assert.equal(match.ignoredFolder, "editor");
  assert.deepEqual(match.matches, []);
});

test("code lens reports an excluded server file on the client pass", () => {
  assert.equal(scriptLensLabel({
    pass: "client",
    defines: ["SANDBOX"],
    wraps: [{ pattern: ".Server.cs", symbol: "SERVER" }],
  }), "S&box: SERVER (.Server.cs) · excluded from the client compile");
});

test("path join stays inside the project directory", () => {
  const root = path.resolve("C:/game");
  const relative = path.relative(root, path.join(root, "Code", "Player.Server.cs"));
  assert.equal(patternMatches(".Server.cs", relative), true);
});
