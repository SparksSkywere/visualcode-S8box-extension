import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { discoverLibraries, librariesForFile, libraryCompileItems } from "../src/lib/libraries";
import { frameworkReferencesForUsings } from "../src/lib/framework";
import { frameworkMajor, listDotnetHosts, readTargetFramework, sdkChannelForFramework, sdkSupportsFramework, userSdkInstallDirectory } from "../src/lib/sdk";
import { parseUsings } from "../src/lib/usings";
import { syncFrameworkReferencesText, syncLibrarySourcesText } from "../src/lib/csproj";
import { FRAMEWORK_TARGET_MARK, isOwnedFrameworkTarget, renderFrameworkTarget } from "../src/lib/frameworkTarget";
import { hostEnvironment, mergeWorkspaceSettings } from "../src/lib/workspaceSettings";

test("discovers library folders and flags a missing project file", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s8box-lib-"));
  try {
    const ready = path.join(root, "Libraries", "ReadyLib");
    const skipped = path.join(root, "Libraries", "SkippedLib");
    fs.mkdirSync(path.join(ready, "Code"), { recursive: true });
    fs.mkdirSync(skipped, { recursive: true });
    fs.writeFileSync(path.join(ready, "ready.sbproj"), "{ \"Title\": \"Ready\", \"Type\": \"library\" }\n");
    fs.writeFileSync(path.join(ready, "Code", "Widget.cs"), "namespace ReadyLib;\n");
    fs.writeFileSync(path.join(skipped, "Loose.cs"), "namespace SkippedLib;\n");

    const libraries = discoverLibraries(root);
    assert.deepEqual(libraries.map((library) => [library.name, library.status]), [
      ["ReadyLib", "ready"],
      ["SkippedLib", "missing-project"],
    ]);
    assert.equal(libraries[0].sourceFiles.some((file) => file.endsWith("Widget.cs")), true);
    assert.equal(libraries[1].sourceFiles.some((file) => file.endsWith("Loose.cs")), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("library compile items skip files already in the game project", () => {
  const items = libraryCompileItems(
    "C:/game/Code",
    [{
      name: "WaterSystem",
      directory: "C:/game/Libraries/WaterSystem",
      files: [
        "C:/game/Libraries/WaterSystem/Code/Shared.cs",
        "C:/game/Libraries/WaterSystem/Code/OnlyLibrary.cs",
      ],
    }],
    new Set(["shared.cs"]),
  );
  assert.deepEqual(items, [{
    include: "../Libraries/WaterSystem/Code/OnlyLibrary.cs",
    link: "Libraries/WaterSystem/Code/OnlyLibrary.cs",
  }]);
});

test("writes and clears the library source region", () => {
  const csproj = "<Project>\n  <PropertyGroup>\n    <DefineConstants>SANDBOX</DefineConstants>\n  </PropertyGroup>\n</Project>\n";
  const once = syncLibrarySourcesText(csproj, [{ include: "../Libraries/ReadyLib/Code/Widget.cs", link: "Libraries/ReadyLib/Code/Widget.cs" }]);
  assert.match(once, /s8box:libraries/);
  assert.match(once, /Widget\.cs/);
  const cleared = syncLibrarySourcesText(once, []);
  assert.equal(cleared.includes("s8box:libraries"), false);
  assert.match(cleared, /SANDBOX/);
});

test("reads the generated target framework and compares it with installed SDKs", () => {
  assert.equal(readTargetFramework("<TargetFramework>net11.0</TargetFramework>"), "net11.0");
  assert.equal(frameworkMajor("net11.0"), 11);
  assert.equal(sdkSupportsFramework([{ version: "10.0.405", directory: "C:/sdk", major: 10, hostDirectory: "C:/dotnet" }], "net11.0"), false);
  assert.equal(sdkSupportsFramework([{ version: "11.0.101", directory: "C:/sdk", major: 11, hostDirectory: "C:/dotnet11" }], "net11.0"), true);
});

test("reads usings from the open file and maps them to libraries and framework assemblies", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s8box-file-"));
  try {
    const library = path.join(root, "Libraries", "WaterSystem");
    fs.mkdirSync(path.join(library, "Code"), { recursive: true });
    fs.writeFileSync(path.join(library, "water.sbproj"), "{ \"Title\": \"Water\", \"Type\": \"library\" }\n");
    fs.writeFileSync(path.join(library, "Code", "Ocean.cs"), "namespace WaterSystem;\n");
    const refs = path.join(root, "refs");
    fs.mkdirSync(refs, { recursive: true });
    fs.writeFileSync(path.join(refs, "System.Collections.dll"), "");
    fs.writeFileSync(path.join(refs, "System.Text.Json.dll"), "");

    const usings = parseUsings("using System;\nusing System.Collections.Generic;\nusing System.Text.Json;\nusing WaterSystem;\n");
    assert.deepEqual(usings, ["System", "System.Collections.Generic", "System.Text.Json", "WaterSystem"]);
    assert.deepEqual(
      librariesForFile(discoverLibraries(root), usings, path.join(root, "Code", "Game.cs")).map((item) => item.name),
      ["WaterSystem"],
    );
    assert.deepEqual(
      frameworkReferencesForUsings(usings, [refs]).map((item) => item.include),
      ["System.Collections", "System.Text.Json"],
    );

    const csproj = "<Project>\n  <PropertyGroup>\n    <DefineConstants>SANDBOX</DefineConstants>\n  </PropertyGroup>\n</Project>\n";
    const next = syncFrameworkReferencesText(csproj, [{ include: "System.Text.Json", hintPath: "C:/refs/System.Text.Json.dll" }]);
    assert.match(next, /s8box:framework/);
    assert.match(next, /System\.Text\.Json\.dll/);
    assert.equal(syncFrameworkReferencesText(next, []).includes("s8box:framework"), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("workspace settings keep existing keys when the SDK host is written", () => {
  const next = mergeWorkspaceSettings("{\n  \"slang.workspaceFlavor\": \"vfx\"\n}\n", {
    "dotnet.projectSdkPath": "C:/dotnet11/dotnet.exe",
  });
  assert.match(next, /slang\.workspaceFlavor/);
  assert.match(next, /dotnet\.projectSdkPath/);
  assert.match(next, /C:\/dotnet11\/dotnet\.exe/);
});

test("the special framework target uses SDK properties instead of a machine path", () => {
  const text = renderFrameworkTarget();
  assert.equal(isOwnedFrameworkTarget(text), true);
  assert.match(text, new RegExp(FRAMEWORK_TARGET_MARK));
  assert.match(text, /S8boxResolveFrameworkReferences/);
  assert.match(text, /NetCoreTargetingPackRoot/);
  assert.match(text, /BundledNETCoreAppPackageVersion/);
  assert.match(text, /\$\(TargetFramework\)/);
  assert.equal(/[A-Za-z]:[\\/]/.test(text), false);
  assert.equal(text.includes("sky94"), false);
});

test("SDK discovery stays on standard user folders and strips a dumped PATH", () => {
  assert.equal(sdkChannelForFramework("net11.0"), "11.0");
  assert.match(userSdkInstallDirectory().replace(/\\/g, "/"), /\/\.dotnet$/);
  const env = hostEnvironment({ Path: "C:/old;C:/tools", KEEP: "1" }, "C:/Users/example/.dotnet");
  assert.equal(env.Path, undefined);
  assert.equal(env.KEEP, "1");
  assert.equal(env.DOTNET_ROOT, "C:/Users/example/.dotnet");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s8box-sdk-"));
  try {
    const host = path.join(root, "dotnet-home");
    fs.mkdirSync(path.join(host, "sdk", "11.0.101"), { recursive: true });
    fs.writeFileSync(path.join(host, process.platform === "win32" ? "dotnet.exe" : "dotnet"), "");
    const found = listDotnetHosts(undefined, [host]).some((entry) => entry.directory.toLowerCase() === host.toLowerCase() || path.resolve(entry.directory).toLowerCase() === path.resolve(host).toLowerCase());
    assert.equal(found, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
