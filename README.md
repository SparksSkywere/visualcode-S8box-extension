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

The S&box activity-bar view lists define constants, file directives, and assembly references for each project.

## Build

`npm test` compiles the extension and runs the unit tests. `npm run package` writes a `.vsix`. Install that file in VS Code or Cursor with **Extensions: Install from VSIX**.

Publishing to the Marketplace needs a publisher account that matches `"publisher"` in `package.json` (`sparks`) and a Personal Access Token. Create the publisher at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage), then:

```bash
npx vsce login sparks
npm run publish
```

GitHub Actions runs the tests on every push. Publishing a GitHub Release also uploads the `.vsix` and, when the `VSCE_PAT` repository secret is set, publishes that version to the Marketplace.
