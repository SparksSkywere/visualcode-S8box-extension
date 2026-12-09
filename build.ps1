$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

npm run package
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}

$manifest = Get-Content (Join-Path $PSScriptRoot "package.json") -Raw | ConvertFrom-Json
$packageName = "$($manifest.name)-$($manifest.version).vsix"
$built = Join-Path $PSScriptRoot $packageName
if (-not (Test-Path $built)) {
  throw "Build did not produce $packageName"
}

$dist = Join-Path $PSScriptRoot "Dist"
New-Item -ItemType Directory -Force -Path $dist | Out-Null
Get-ChildItem $dist -Filter *.vsix -ErrorAction SilentlyContinue | Remove-Item -Force
Move-Item $built (Join-Path $dist $packageName) -Force
Write-Host (Join-Path $dist $packageName)
