# S&box Support

Visual Studio Code tools for [s&box](https://sbox.game) scripts. The extension edits the `.sbproj` compiler settings the s&box editor actually compiles, and it shows which `SERVER` and `CLIENT` branches a script belongs to.

## Directives

Two different settings live under `Metadata.Compiler`:

- **Define constants** (`DefineConstants`) are symbols defined for every compile, such as `SANDBOX;ADDON;DEBUG`.
- **File directives** (`ReplacementDirectives`) map a filename suffix to a symbol. Matching files are wrapped in `#if SYMBOL`. Published projects use `".Server.cs": "SERVER"`. `SERVER` and `CLIENT` are supplied by the compiler for that pass, so they do not belong in `DefineConstants`.

In a C# file:

- The CodeLens on the first line names the define constants and any file directive that wraps the file.
- **S&box: Select Compile Pass** chooses Server, Client, or All branches. Server and Client tint lines that pass leaves out. The status bar shows the current pass.
- Snippets `sbox-server`, `sbox-client`, and `sbox-split` insert `#if` regions.
- **S&box: Wrap Selection in Directive** wraps the current lines.
- Completions and hovers on `#if` / `#elif` explain the project symbols.

The C# extension still fades `#if` regions using the generated `.csproj`. **S&box: Update Generated Projects for IntelliSense** writes the selected pass and your assembly references into those files. The s&box editor can overwrite them the next time it compiles; `.sbproj` stays the source of truth.

## Navigation

Go to Definition, Find All References, Peek, and opening a type from `Sandbox.*.dll` stay with the C# extension, the same commands Visual Studio uses. This extension does not provide a second language server and does not restart the C# one.

s&box scripts have to remain part of the generated `.csproj`. The C# extension's file-based programs feature (`dotnet run app.cs`) otherwise takes a script for itself, and definition and library lookup stop seeing the Sandbox assemblies. In an s&box workspace this extension turns that feature off. Set **S&box: Keep Scripts In C# Project** to false to leave the C# setting alone.

## Namespaces

s&box sets `RootNamespace` to `Sandbox`. Game scripts use their own namespaces, so the C# extension reports IDE0130, "namespace does not match folder structure", on files that do not follow that root. This extension adds a marked block to the project's `.editorconfig` that turns that diagnostic off. Set **S&box: Suppress Namespace Mismatch** to false to leave the file alone.

## Libraries

s&box loads libraries from the project's `Libraries` folder. Each library folder needs exactly one `.sbproj`. A folder with none, or with more than one, is skipped, and types from that library stay unresolved.

The S&box sidebar lists those folders under **Libraries**. A missing or extra `.sbproj` shows as a warning on the `.sbproj` in the Problems panel.

Game code and library code are separate compiles in the editor. The generated `Code/.csproj` only includes files under `Code`, so a library namespace can stay red in VS Code even when the folder is on disk. By default this extension adds the library sources the open file uses. Opening another file updates that set, so unused libraries stay out of the C# project. Files that already exist under `Code` or `Editor` are not added again. Set **S&box: Include Library Sources** to false to leave the generated projects alone.

The S&box sidebar follows the open file: it lists that file's project and the libraries that file uses.

## SDK and engine folders

`using System.Collections.Generic` and `using System.Text.Json` stay red when the C# host cannot load the generated target framework. The extension reads that framework from the generated `.csproj`, then looks on this computer for a matching .NET SDK: PATH, Program Files, `~/.dotnet`, a sidecar install, and **S&box: Dotnet Path**. When the PATH host is too old, it writes the discovered `dotnet.projectSdkPath` and `DOTNET_ROOT` into the workspace and asks for a window reload. It does not store a machine-specific PATH dump.

Beside each generated project it writes `Directory.Build.targets` with `S8boxResolveFrameworkReferences`. That target uses the loaded SDK's targeting pack (`NetCoreTargetingPackRoot`, `BundledNETCoreAppPackageVersion`, `TargetFramework`) so `System.*` references resolve on any computer. If no matching SDK is installed, **S&box: Install Matching .NET SDK** installs it into `~/.dotnet` for the current user. The Problems panel reports a missing SDK on the generated `.csproj`.

Set **S&box: Dotnet Path** when the SDK lives outside the usual folders.

Engine assemblies are resolved from **S&box: Managed Assemblies Folder**, then `FACEPUNCH_ENGINE`, `SBOX_MANAGED`, `SBOX`, and a Steam install.

## Assembly references

`Sandbox.*` and `Facepunch.*` assemblies come from the s&box install. They are listed once under **Engine**, and they are not shown under a project or written to the `.sbproj`.

`Metadata.Compiler.AssemblyReferences` is the project list: extra assemblies by name or by path without `.dll` (`C:/libs/SharpHook`). While the whitelist is on, only `Sandbox.*` and `Facepunch.*` are compiled. Set `Compiler.Whitelist` to false for a standalone or tool project. That package cannot be published.

Add references from the S&box sidebar, or with **S&box: Add Assembly Reference** and **S&box: Add Assembly Reference from DLL**. The DLL picker stores the path without the extension. Problems in the `.sbproj` show up in the Problems panel.

Set **S&box: Managed Assemblies Folder** to your `sbox/bin/managed` directory when it is not detected automatically. That folder is used to check names such as `Sandbox.Menu` and to write `HintPath` values for IntelliSense.

## Run this extension

1. Open this folder in VS Code or Cursor.
2. Run `npm install`.
3. Press F5 (**Run Extension**).
4. In the Extension Development Host, open a folder that contains a `.sbproj`.

The S&box activity-bar view lists define constants, file directives, libraries, and assembly references for each project.

## Build

Run `.\build.ps1`. It runs the tests and writes the `.vsix` into `Dist`. Install that file in VS Code.
