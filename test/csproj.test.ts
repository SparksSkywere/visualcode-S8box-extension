import assert from "node:assert/strict";
import test from "node:test";
import { mergeDefines, syncCsprojText } from "../src/lib/csproj";

const csproj = `<Project Sdk="Microsoft.NET.Sdk.Razor">
  <PropertyGroup>
    <DefineConstants>SANDBOX;DEBUG</DefineConstants>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="Sandbox.Engine">
      <HintPath>C:/sbox/bin/managed/Sandbox.Engine.dll</HintPath>
    </Reference>
  </ItemGroup>
</Project>
`;

test("mergeDefines appends the active pass and project symbols", () => {
  assert.equal(mergeDefines("SANDBOX;DEBUG;SERVER", ["SANDBOX", "ADDON"], "client"), "SANDBOX;DEBUG;ADDON;CLIENT");
  assert.equal(mergeDefines("SANDBOX;SERVER", ["SANDBOX"], "all"), "SANDBOX");
});

test("sync writes the pass symbol and a marked reference group", () => {
  const once = syncCsprojText(csproj, ["SANDBOX", "ADDON"], "server", [
    { include: "SharpHook", hintPath: "C:/libs/SharpHook.dll" },
  ]);
  assert.match(once, /<DefineConstants>SANDBOX;DEBUG;ADDON;SERVER<\/DefineConstants>/);
  assert.match(once, /Sandbox\.Engine/);
  assert.match(once, /s8box:references/);
  assert.match(once, /<HintPath>C:\/libs\/SharpHook\.dll<\/HintPath>/);

  const twice = syncCsprojText(once, ["SANDBOX"], "client", [
    { include: "Npgsql", hintPath: "C:/libs/Npgsql.dll" },
  ]);
  assert.match(twice, /<DefineConstants>SANDBOX;DEBUG;ADDON;CLIENT<\/DefineConstants>/);
  assert.equal(twice.match(/<!-- s8box:references -->/g)?.length, 1);
  assert.equal(twice.includes("SharpHook"), false);
  assert.match(twice, /Npgsql\.dll/);
});

test("sync can also write library compile items", () => {
  const next = syncCsprojText(csproj, ["SANDBOX"], "all", [], [
    { include: "../Libraries/ReadyLib/Code/Widget.cs", link: "Libraries/ReadyLib/Code/Widget.cs" },
  ]);
  assert.match(next, /s8box:libraries/);
  assert.match(next, /<Link>Libraries\/ReadyLib\/Code\/Widget\.cs<\/Link>/);
});

test("an empty reference list removes the marked group", () => {
  const withGroup = syncCsprojText(csproj, ["SANDBOX"], "all", [{ include: "Npgsql" }]);
  const cleared = syncCsprojText(withGroup, ["SANDBOX"], "all", []);
  assert.equal(cleared.includes("s8box:references"), false);
  assert.equal(cleared.includes("Npgsql"), false);
  assert.match(cleared, /Sandbox\.Engine/);
});
