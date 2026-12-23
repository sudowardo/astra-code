param(
    [ValidatePattern('^astra-\d+\.\d+\.\d+-\d+-\d+$')]
    [string] $Tag
)

$ErrorActionPreference = 'Stop'
$repo = 'sudowardo/astra-code'
if (-not $Tag) {
    $Tag = gh release view --repo $repo --json tagName --jq .tagName
    if ($LASTEXITCODE -ne 0 -or -not $Tag) { throw 'Could not resolve the latest Astra release.' }
}

$root = Join-Path $PSScriptRoot '../.t3/astra'
$destination = Join-Path $root $Tag
if (Test-Path -LiteralPath $destination) { throw "Already downloaded: $destination" }

$stage = New-Item -ItemType Directory -Path (Join-Path $root ([guid]::NewGuid().ToString('N')))
try {
    gh release download $Tag --repo $repo --pattern astra.zip --pattern astra.zip.sha256 --dir $stage.FullName
    if ($LASTEXITCODE -ne 0) { throw "Failed to download $Tag." }

    $zip = Join-Path $stage.FullName 'astra.zip'
    $checksum = Get-Content -LiteralPath "$zip.sha256" -Raw
    if ($checksum -notmatch '^([a-f0-9]{64})  astra\.zip\s*$' -or
        (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $Matches[1]) {
        throw 'Astra ZIP checksum mismatch.'
    }
    $build = Join-Path $stage.FullName 'dist'
    Expand-Archive -LiteralPath $zip -DestinationPath $build
    if (-not (Test-Path -LiteralPath "$build/index.html" -PathType Leaf) -or
        -not (Test-Path -LiteralPath "$build/assets" -PathType Container)) {
        throw 'Incomplete Astra frontend.'
    }
    Move-Item -LiteralPath $build -Destination $destination
    (Resolve-Path -LiteralPath $destination).Path
} finally {
    # Only discard this invocation's temporary downloads and incomplete extraction.
    if ($stage.Parent.FullName -eq (Resolve-Path -LiteralPath $root).Path) {
        Remove-Item -LiteralPath $stage.FullName -Recurse -Force
    }
}
