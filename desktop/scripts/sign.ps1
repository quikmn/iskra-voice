# Build step (npm run dist*, build-sidecar.mjs, signctl-sign.cjs), called by scripts/release.ps1's Windows step; not
# run by hand. Signs files with the Iskra code-signing certificate (Certum, "Open Source Developer Viktor Lundgren"),
# SHA256 and timestamped so signatures stay valid after the certificate expires.
# With SignKeeper installed (docs/ci-cd.md, "SignKeeper") it calls "signctl sign", which checks the result and, when
# SimplySign's login has ended, logs in again and retries by itself, so the build goes on instead of failing.
# Without SignKeeper it signs with the certificate itself, as before. It skips quietly if the certificate isn't on
# this machine, so anyone can still build unsigned, except in a release (ISKRA_REQUIRE_SIGNING=1), where a missing
# certificate means SimplySign logged out and the build must stop.
# ISKRA_SIGN_LOG names a file that gets one line per call (release-windows.ps1 reads it when a build stops).
param([Parameter(Mandatory, ValueFromRemainingArguments)][string[]]$Files)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'signkeeper.ps1')

function Write-SignLog([string]$line) {
  if ($env:ISKRA_SIGN_LOG) { Add-Content -LiteralPath $env:ISKRA_SIGN_LOG -Value "$((Get-Date).ToString('HH:mm:ss')) $line" -Encoding UTF8 }
}

$signctl = Find-Signctl
if ($signctl) {
  # signctl's own limit is 600 s; this one only matters if signctl itself stops answering.
  $result = Invoke-Signctl -Signctl $signctl -Arguments (@('sign') + $Files) -LimitSeconds 660
  if ($result.Output) { Write-Host $result.Output }
  if (-not $result.Ok) {
    $line = "Signing failed: $($Files -join ', '): $($result.Message) (signctl exit code $($result.ExitCode))"
    Write-SignLog $line
    Write-Host $line -ForegroundColor Red
    exit 1
  }
  foreach ($file in $Files) { Write-SignLog "Signed $file"; Write-Host "Signed $file" }
  exit 0
}

# Filters on the key usage itself: -CodeSigningCert is missing when the module path points at PowerShell 7's modules.
$cert = Get-ChildItem Cert:\CurrentUser\My |
  Where-Object { $_.HasPrivateKey -and $_.Subject -like '*Open Source Developer Viktor Lundgren*' -and ($_.EnhancedKeyUsageList.ObjectId -contains '1.3.6.1.5.5.7.3.3') } |
  Select-Object -First 1
if (-not $cert) {
  if ($env:ISKRA_REQUIRE_SIGNING -eq '1') { throw 'Signing failed: no code-signing certificate (SimplySign Desktop logged out?)' }
  Write-Host 'No code-signing certificate found: leaving files unsigned.' -ForegroundColor Yellow; exit 0
}
foreach ($file in $Files) {
  $result = Set-AuthenticodeSignature -FilePath $file -Certificate $cert -TimestampServer 'http://time.certum.pl' -HashAlgorithm SHA256
  if ($result.Status -ne 'Valid') { throw "Signing $file failed: $($result.StatusMessage)" }
  Write-Host "Signed $file"
}
