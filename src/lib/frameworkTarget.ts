// Machine-agnostic MSBuild target. Paths come from the SDK that loaded the project.
export const FRAMEWORK_TARGET_FILE = "Directory.Build.targets";
export const FRAMEWORK_TARGET_MARK = "s8box:target";

export function renderFrameworkTarget(eol = "\n"): string {
  const lines = [
    "<Project>",
    `\t<!-- ${FRAMEWORK_TARGET_MARK} -->`,
    "\t<!-- Resolves System.* references from the targeting pack of whichever .NET SDK loaded this project. -->",
    "\t<Target Name=\"S8boxResolveFrameworkReferences\"",
    "\t        AfterTargets=\"ResolveFrameworkReferences\"",
    "\t        BeforeTargets=\"ResolveAssemblyReferences\"",
    "\t        Condition=\"'$(TargetFrameworkIdentifier)' == '.NETCoreApp'\">",
    "\t\t<ItemGroup>",
    "\t\t\t<_S8boxResolvedRuntime Include=\"@(Reference)\" Condition=\"'%(Filename)' == 'System.Runtime' or '%(Identity)' == 'System.Runtime'\" />",
    "\t\t</ItemGroup>",
    "\t\t<PropertyGroup Condition=\"'@(_S8boxResolvedRuntime)' == ''\">",
    "\t\t\t<_S8boxRefDir Condition=\"'$(NetCoreTargetingPackRoot)' != '' and '$(BundledNETCoreAppPackageVersion)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(NetCoreTargetingPackRoot)'))Microsoft.NETCore.App.Ref/$(BundledNETCoreAppPackageVersion)/ref/$(TargetFramework)</_S8boxRefDir>",
    "\t\t\t<_S8boxRefDir Condition=\"'$(_S8boxRefDir)' == '' and '$(NetCoreRoot)' != '' and '$(BundledNETCoreAppPackageVersion)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(NetCoreRoot)'))packs/Microsoft.NETCore.App.Ref/$(BundledNETCoreAppPackageVersion)/ref/$(TargetFramework)</_S8boxRefDir>",
    "\t\t\t<_S8boxRefDir Condition=\"'$(_S8boxRefDir)' == '' and '$(DOTNET_ROOT)' != '' and '$(BundledNETCoreAppPackageVersion)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(DOTNET_ROOT)'))packs/Microsoft.NETCore.App.Ref/$(BundledNETCoreAppPackageVersion)/ref/$(TargetFramework)</_S8boxRefDir>",
    "\t\t</PropertyGroup>",
    "\t\t<ItemGroup Condition=\"'@(_S8boxResolvedRuntime)' == '' and '$(_S8boxRefDir)' != '' and Exists('$(_S8boxRefDir)')\">",
    "\t\t\t<_S8boxFrameworkReference Include=\"$(_S8boxRefDir)/*.dll\" />",
    "\t\t\t<Reference Include=\"@(_S8boxFrameworkReference)\">",
    "\t\t\t\t<Private>false</Private>",
    "\t\t\t</Reference>",
    "\t\t</ItemGroup>",
    "\t</Target>",
    `\t<!-- /${FRAMEWORK_TARGET_MARK} -->`,
    "</Project>",
    "",
  ];
  return lines.join(eol);
}

export function isOwnedFrameworkTarget(text: string): boolean {
  return text.includes(`<!-- ${FRAMEWORK_TARGET_MARK} -->`);
}
