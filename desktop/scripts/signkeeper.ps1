# Shared by desktop/scripts/sign.ps1 (Windows PowerShell 5.1) and scripts/release-checks.psm1 (PowerShell 7); not run
# by hand. The way to SignKeeper, the tray app that owns code signing on the home PC (C:\Dev\SignKeeper): its command
# line program signctl.exe logs SimplySign Desktop in, keeps the login alive during a build, signs, checks and retries
# by itself. Nothing here waits without a time limit or asks a question. docs/ci-cd.md, "SignKeeper".

function Get-SignctlInstallPath {
  if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\SignKeeper\signctl.exe' } else { '' }
}

# signctl.exe: where SignKeeper installs it, else on PATH; $null when it isn't installed (then the release uses its own
# SimplySign scripts, as before SignKeeper). SIGNKEEPER_SIGNCTL names another file (tests use a stand-in); its value
# "none" means "not installed".
function Find-Signctl {
  $override = $env:SIGNKEEPER_SIGNCTL
  if ($override) {
    if ($override -ne 'none' -and (Test-Path -LiteralPath $override -PathType Leaf)) { return (Resolve-Path -LiteralPath $override).Path }
    return $null
  }
  $installed = Get-SignctlInstallPath
  if ($installed -and (Test-Path -LiteralPath $installed -PathType Leaf)) { return $installed }
  $onPath = Get-Command signctl.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($onPath) { return $onPath.Path }
  return $null
}

# One argument list as a Windows command line (the quoting rules of CommandLineToArgvW).
function ConvertTo-CommandLine {
  param([string[]]$Arguments = @())
  $parts = foreach ($a in $Arguments) {
    if ($a -ne '' -and $a -notmatch '[\s"]') { $a; continue }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    $slashes = 0
    foreach ($c in $a.ToCharArray()) {
      if ($c -eq '\') { $slashes++; continue }
      if ($c -eq '"') { [void]$sb.Append('\', $slashes * 2 + 1) } elseif ($slashes) { [void]$sb.Append('\', $slashes) }
      $slashes = 0
      [void]$sb.Append($c)
    }
    if ($slashes) { [void]$sb.Append('\', $slashes * 2) }
    [void]$sb.Append('"')
    $sb.ToString()
  }
  $parts -join ' '
}

# Runs a program with a time limit; its standard input is closed, so it can't wait for a person. Over the limit, the
# program and everything it started are stopped. Returns ExitCode ($null when stopped), TimedOut, Seconds, and with
# -Capture also Output (what it printed) and LastLine. Without -Capture the output goes straight to the console.
function Invoke-Limited {
  param(
    [Parameter(Mandatory)][string]$FilePath,
    [string[]]$Arguments = @(),
    [Parameter(Mandatory)][int]$Seconds,
    [switch]$Capture,
    [string]$WorkingDirectory = ''
  )
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FilePath
  if ($PSVersionTable.PSVersion.Major -ge 6) { foreach ($a in $Arguments) { $psi.ArgumentList.Add($a) } }
  else { $psi.Arguments = ConvertTo-CommandLine $Arguments }
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  if ($WorkingDirectory) { $psi.WorkingDirectory = $WorkingDirectory }
  if ($Capture) { $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $p = [System.Diagnostics.Process]::Start($psi)
  try { $p.StandardInput.Close() } catch { $null = $_ }
  if ($Capture) { $outTask = $p.StandardOutput.ReadToEndAsync(); $errTask = $p.StandardError.ReadToEndAsync() }
  $timedOut = -not $p.WaitForExit([int]([Math]::Min([double]$Seconds * 1000, [int]::MaxValue)))
  if ($timedOut) {
    if ($PSVersionTable.PSVersion.Major -ge 6) { try { $p.Kill($true) } catch { $null = $_ } }
    else { & "$env:SystemRoot\System32\cmd.exe" /d /c "taskkill /T /F /PID $($p.Id) >nul 2>&1" }
    $null = $p.WaitForExit(10000)
  }
  $text = ''
  $last = ''
  if ($Capture) {
    if ($outTask.Wait(5000)) { $text = $outTask.Result }
    # The last line is the last one on standard output (signctl's closing line); what came on standard error is put
    # after it in Output, and counts as the last line only when standard output had nothing.
    $last = @($text -split '\r?\n' | Where-Object { $_.Trim() }) | Select-Object -Last 1
    if ($errTask.Wait(5000) -and $errTask.Result) {
      if (-not $last) { $last = @($errTask.Result -split '\r?\n' | Where-Object { $_.Trim() }) | Select-Object -Last 1 }
      $text = ($text.TrimEnd() + [Environment]::NewLine + $errTask.Result)
    }
  }
  [pscustomobject]@{
    ExitCode = $(if ($timedOut) { $null } else { $p.ExitCode })
    TimedOut = $timedOut
    Seconds  = [int]$watch.Elapsed.TotalSeconds
    Output   = $text.Trim()
    LastLine = "$last".Trim()
  }
}

# What a signctl exit code means when signctl itself printed nothing (SignKeeper's SPEC.md).
function Get-SignctlMeaning {
  param($ExitCode)
  switch ("$ExitCode") {
    '0'  { 'done' }
    '2'  { 'signctl was called the wrong way' }
    '10' { 'Certum refused the login' }
    '11' { 'logins are paused for 30 minutes after refused logins' }
    '12' { 'no SimplySign seed is stored on this PC' }
    '13' { "Certum or the network can't be reached" }
    '14' { 'SimplySign Desktop is missing or not responding' }
    '15' { 'the code-signing certificate is expired or missing' }
    '16' { 'signctl ran out of time' }
    '17' { 'no signed-in Windows desktop' }
    '18' { 'a file could not be signed' }
    default { "signctl ended with exit code $ExitCode" }
  }
}

# Runs "signctl <arguments>" with this script's own limit on top of signctl's: Ok, ExitCode ($null when it was
# stopped at the limit), Message (signctl's last line, in plain words), Output.
function Invoke-Signctl {
  param([Parameter(Mandatory)][string]$Signctl, [Parameter(Mandatory)][string[]]$Arguments, [Parameter(Mandatory)][int]$LimitSeconds)
  $r = Invoke-Limited -FilePath $Signctl -Arguments $Arguments -Seconds $LimitSeconds -Capture
  if ($r.TimedOut) {
    return [pscustomobject]@{ Ok = $false; ExitCode = $null; Output = $r.Output; Message = "signctl $($Arguments[0]) didn't finish within $LimitSeconds s and was stopped" }
  }
  $message = $r.LastLine
  if (-not $message) { $message = Get-SignctlMeaning $r.ExitCode }
  [pscustomobject]@{ Ok = ($r.ExitCode -eq 0); ExitCode = $r.ExitCode; Output = $r.Output; Message = $message }
}
