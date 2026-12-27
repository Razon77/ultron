# Build a Nashmi Assistant Windows release zip.
# Run on Windows from the repo root. Bundled OAuth credentials come from
# environment variables (CI secrets) and are written ONLY into the staging
# folder as bundled_oauth.json - never committed. Without them the build
# still works, but sign-in falls back to manual one-time setup fields.
$ErrorActionPreference = "Stop"

$stage = Join-Path $PWD "dist\NashmiAssistant"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage | Out-Null

Write-Host "Installing Python dependencies..."
uv sync --locked --extra desktop --extra voice --extra ultron-desktop --extra browser

Write-Host "Building frontend..."
Push-Location frontend
npx.cmd -y npm@11.19.0 ci
npm.cmd run build
Pop-Location

Write-Host "Staging app files..."
$items = @("src", "configs", "frontend\dist", "Start Ultron.cmd",
           "LICENSE", "NOTICE", "CHANGES-FORK.md", "README.md", "pyproject.toml")
foreach ($item in $items) {
    if (Test-Path $item) { Copy-Item $item $stage -Recurse -Force }
}

# Inject bundled one-press OAuth credentials from CI secrets, if present.
$bundled = @{}
foreach ($svc in @("google", "github", "dropbox", "spotify")) {
    $id = [Environment]::GetEnvironmentVariable("NASHMI_$($svc.ToUpper())_CLIENT_ID")
    $secret = [Environment]::GetEnvironmentVariable("NASHMI_$($svc.ToUpper())_CLIENT_SECRET")
    if ($id) {
        $entry = @{ client_id = $id }
        if ($secret) { $entry.client_secret = $secret }
        $bundled[$svc] = $entry
    }
}
if ($bundled.Count -gt 0) {
    $bundled | ConvertTo-Json -Depth 3 |
        Set-Content (Join-Path $stage "bundled_oauth.json") -Encoding utf8
    Write-Host "Bundled one-press credentials for: $($bundled.Keys -join ', ')"
} else {
    Write-Warning "No NASHMI_*_CLIENT_ID env vars set: build will show manual setup fields."
}

$zip = Join-Path $PWD "dist\NashmiAssistant-windows.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path "$stage\*" -DestinationPath $zip
Write-Host "Done: $zip"
