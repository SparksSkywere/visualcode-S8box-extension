import assert from "node:assert/strict";
import test from "node:test";
import { defineEntries, directiveEntries, engineAssemblyEntries, projectAssemblyEntries } from "../src/lib/listings";

test("a project without compiler settings still lists the default directive and engine assemblies", () => {
  assert.deepEqual(defineEntries(undefined, []), [{ symbol: "SANDBOX", builtin: true }]);
  assert.deepEqual(directiveEntries([]), [
    { pattern: "", symbol: "SERVER", builtin: true },
    { pattern: "", symbol: "CLIENT", builtin: true },
  ]);
  assert.deepEqual(engineAssemblyEntries(["Sandbox.System", "Sandbox.Engine"]), [
    { reference: "Sandbox.System", builtin: true },
    { reference: "Sandbox.Engine", builtin: true },
  ]);
  assert.deepEqual(projectAssemblyEntries([], ["Sandbox.System"]), []);
});

test("stored settings replace the built-in entry of the same name", () => {
  assert.deepEqual(defineEntries("SANDBOX;DEBUG", ["SANDBOX", "DEBUG"]), [
    { symbol: "SANDBOX", builtin: false },
    { symbol: "DEBUG", builtin: false },
  ]);
  assert.deepEqual(directiveEntries([{ pattern: ".Server.cs", symbol: "SERVER" }]), [
    { pattern: ".Server.cs", symbol: "SERVER", builtin: false },
    { pattern: "", symbol: "CLIENT", builtin: true },
  ]);
  assert.deepEqual(projectAssemblyEntries([
    "Sandbox.System",
    "C:/libs/Sandbox.System.dll",
    "Facepunch.ActionGraphs",
    "Sandbox.Menu",
    "MyGame.Shared",
  ], ["Sandbox.System"]), [
    { reference: "MyGame.Shared", builtin: false },
  ]);
});

test("sandbox and facepunch names stay off the project list without an engine install", () => {
  assert.deepEqual(engineAssemblyEntries([]), []);
  assert.deepEqual(projectAssemblyEntries(["Sandbox.Menu", "libs/Facepunch.Utility.dll", "SharpHook"], []), [
    { reference: "SharpHook", builtin: false },
  ]);
});
