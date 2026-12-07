import assert from "node:assert/strict";
import test from "node:test";
import { evaluatePreprocessor, inactiveLineSpans } from "../src/lib/preprocessor";

const serverClient = [
  "using Sandbox;",
  "#if SERVER",
  "int server;",
  "#elif CLIENT",
  "int client;",
  "#endif",
  "int shared;",
].join("\n");

test("server pass keeps the server branch", () => {
  assert.deepEqual(inactiveLineSpans(serverClient, new Set(["SERVER"])), [{ start: 4, end: 4 }]);
});

test("client pass keeps the client branch", () => {
  assert.deepEqual(inactiveLineSpans(serverClient, new Set(["CLIENT"])), [{ start: 2, end: 2 }]);
});

test("else runs when the symbol is missing", () => {
  const source = ["#if SERVER", "int server;", "#else", "int client;", "#endif"].join("\n");
  assert.deepEqual(inactiveLineSpans(source, new Set()), [{ start: 1, end: 1 }]);
});

test("nested directives stay inside an inactive parent", () => {
  const source = ["#if SERVER", "#if DEBUG", "int inner;", "#endif", "int outer;", "#endif"].join("\n");
  assert.deepEqual(inactiveLineSpans(source, new Set(["DEBUG"])), [
    { start: 2, end: 2 },
    { start: 4, end: 4 },
  ]);
  assert.deepEqual(inactiveLineSpans(source, new Set(["SERVER"])), [{ start: 2, end: 2 }]);
});

test("expressions support not, and, or, and equality", () => {
  const symbols = new Set(["DEBUG"]);
  assert.equal(evaluatePreprocessor("!SERVER && DEBUG", symbols), true);
  assert.equal(evaluatePreprocessor("SERVER || DEBUG", symbols), true);
  assert.equal(evaluatePreprocessor("DEBUG == false", symbols), false);
  assert.equal(evaluatePreprocessor("SERVER == false", new Set()), true);
  assert.equal(evaluatePreprocessor("(SERVER || CLIENT) && DEBUG", new Set(["CLIENT", "DEBUG"])), true);
});

test("unknown expressions are not hidden", () => {
  const source = ["#if defined(SERVER)", "int value;", "#endif"].join("\n");
  assert.deepEqual(inactiveLineSpans(source, new Set()), []);
});

test("a hash inside a string is not a directive", () => {
  const source = ["string s = \"#if SERVER\";", "int value;"].join("\n");
  assert.deepEqual(inactiveLineSpans(source, new Set()), []);
});
