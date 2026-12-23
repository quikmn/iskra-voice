// The way to SignKeeper (desktop/scripts/signkeeper.ps1, sign.ps1, signctl-sign.cjs, and Confirm-Signing and the staged
// Windows build in scripts/release-checks.psm1), with a stand-in for signctl: a small node script that follows
// SignKeeper's command line (ensure and sign, their exit codes, a last line in plain words). Never the real signctl,
// SimplySign or certificate. Needs PowerShell 7 (pwsh); the two tests of sign.ps1 also need Windows PowerShell.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const module = join(here, 'release-checks.psm1')
const windows = process.platform === 'win32'
const hasPwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0
const skip = hasPwsh ? false : 'pwsh is not installed'
const skipWindows = windows && hasPwsh ? false : 'needs Windows (Windows PowerShell runs sign.ps1)'
const q = (s) => `'${s.replaceAll("'", "''")}'`

// The stand-in: STANDIN_LOG gets one line per call; STANDIN_ENSURE is ensure's exit code (default 0) and
// STANDIN_ENSURE_SLEEP how long it takes; STANDIN_SIGN_FAIL=1 refuses every signature (exit code 18).
const dir = mkdtempSync(join(tmpdir(), 'iskra-signctl-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const standinScript = join(dir, 'signctl-standin.cjs')
writeFileSync(standinScript, `
const { appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
const lines = { 10: 'Certum refused the login.', 13: "Certum can't be reached (no network).", 15: 'The code-signing certificate has expired.', 18: 'A file could not be signed.' }
if (process.env.STANDIN_LOG) appendFileSync(process.env.STANDIN_LOG, args.join(' ') + '\\n')
// The closing line goes to standard output; a note on standard error after it must not become the reason.
const end = (code, line) => { console.log(line); if (process.env.STANDIN_NOTE) console.error('signctl: a note on standard error'); process.exit(code) }
if (args[0] === 'ensure') {
  if (process.env.STANDIN_ENSURE_SLEEP) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.STANDIN_ENSURE_SLEEP) * 1000)
  const code = Number(process.env.STANDIN_ENSURE || 0)
  end(code, code === 0 ? 'Ready: the test signature worked, 110 minutes left.' : lines[code])
}
if (args[0] === 'sign') {
  if (process.env.STANDIN_SIGN_FAIL === '1') end(18, 'Not signed: ' + args[1] + ': the login ended and logging in again did not work.')
  end(0, 'Signed ' + (args.length - 1) + ' file(s).')
}
end(2, 'Usage: signctl ensure | run | sign | status | test | doctor')
`)
const standin = join(dir, windows ? 'signctl.cmd' : 'signctl')
writeFileSync(standin, windows ? `@node "${standinScript}" %*\r\n@exit /b %ERRORLEVEL%\r\n` : `#!/bin/sh\nexec node "${standinScript}" "$@"\n`)
if (!windows) chmodSync(standin, 0o755)
let logs = 0
const newLog = () => join(dir, `calls-${++logs}.log`)
const calls = (log) => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [])

// Runs a PowerShell snippet with the module loaded; returns its JSON output.
function ps(body, env = {}) {
  const script = `$ErrorActionPreference = 'Stop'; Import-Module ${q(module)} -Force\n${body}`
  const base = { ...process.env }
  delete base.GITHUB_ACTIONS
  delete base.SIGNKEEPER_SIGNCTL
  const out = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...base, ...env } })
  // The JSON is the last line (a step may print a line of its own before it).
  return JSON.parse(out.trim().split(/\r?\n/).pop())
}
const result = '| Select-Object Ok, Reason, Message, ExpiresSoon, SignKeeper, AutoLogin | ConvertTo-Json -Compress'
const fakeCert = (days) =>
  `[pscustomobject]@{ HasPrivateKey = $true; Subject = 'CN=Open Source Developer Viktor Lundgren'; EnhancedKeyUsageList = @([pscustomobject]@{ ObjectId = '1.3.6.1.5.5.7.3.3' }); NotAfter = (Get-Date '2026-10-15').AddDays(${days}) }`

test('Find-Signctl: the installed program; SIGNKEEPER_SIGNCTL names another, and "none" or a missing file mean not installed', { skip }, () => {
  const find = (value) => ps('ConvertTo-Json -Compress -InputObject @{ Path = (Find-Signctl) }', { SIGNKEEPER_SIGNCTL: value }).Path
  assert.equal(find('none'), null)
  assert.equal(find(join(dir, 'no-such-signctl.exe')), null)
  assert.equal(find(standin), standin)
})

test('Confirm-Signing with SignKeeper: "signctl ensure" decides, with its own words', { skip }, () => {
  const log = newLog()
  const confirm = (env, args = '') => ps(`$r = Confirm-SigningWithSignKeeper -Signctl ${q(standin)} ${args}; [pscustomobject]$r ${result}`, { STANDIN_LOG: log, ...env })
  const ok = confirm({}, `-Certificates @(${fakeCert(200)}) -Now (Get-Date '2026-10-15')`)
  assert.equal(ok.Ok, true)
  assert.equal(ok.SignKeeper, true)
  assert.equal(ok.ExpiresSoon, false)
  assert.match(ok.Message, /^signing works \(Open Source Developer Viktor Lundgren, valid until 2027-05-03\); SignKeeper: Ready: the test signature worked, 110 minutes left\.$/)
  assert.equal(confirm({}, `-Certificates @(${fakeCert(20)}) -Now (Get-Date '2026-10-15')`).ExpiresSoon, true)

  const refused = confirm({ STANDIN_ENSURE: '10' })
  assert.equal(refused.Ok, false)
  assert.equal(refused.Reason, 'signkeeper')
  assert.match(refused.Message, /^SignKeeper: code signing isn't ready: Certum refused the login \(signctl exit code 10\)\. On the home PC, signctl doctor lists what is wrong; then run scripts\/release\.ps1 again\.$/)
  assert.match(confirm({ STANDIN_ENSURE: '13', GITHUB_ACTIONS: 'true', STANDIN_NOTE: '1' }).Message, /^SignKeeper: code signing isn't ready: Certum can't be reached \(no network\) \(signctl exit code 13\)\..* then re-run the failed jobs of this Release run\.$/)

  // An expired or missing certificate is its own problem: renew, not log in.
  const expired = confirm({ STANDIN_ENSURE: '15' })
  assert.equal(expired.Reason, 'expired')
  assert.match(expired.Message, /certificate has expired \(signctl exit code 15\)\. Renew or restore the certificate/)
  assert.deepEqual(calls(log), ['ensure', 'ensure', 'ensure', 'ensure', 'ensure'])
})

test('Confirm-Signing with SignKeeper: a signctl that does not answer is stopped at the limit', { skip }, () => {
  const started = Date.now()
  const r = ps(`$r = Confirm-SigningWithSignKeeper -Signctl ${q(standin)} -LimitSeconds 2; [pscustomobject]$r ${result}`, { STANDIN_ENSURE_SLEEP: '60' })
  assert.equal(r.Ok, false)
  assert.match(r.Message, /signctl ensure didn't finish within 2 s and was stopped \(signctl was stopped\)/)
  assert.ok(Date.now() - started < 30_000, 'stopped at the limit, not after the 60 s')
})

test('Confirm-Signing: SignKeeper when it is installed; the release\'s own SimplySign scripts when it is not', { skip }, () => {
  // Installed: signctl decides and nothing of the old way runs.
  const log = newLog()
  const viaSignKeeper = ps(`$r = Confirm-Signing; [pscustomobject]$r ${result}`, { SIGNKEEPER_SIGNCTL: standin, STANDIN_LOG: log })
  assert.equal(viaSignKeeper.SignKeeper, true)
  assert.deepEqual(calls(log), ['ensure'])
  // Not installed ('' or none): the old way, here with its test signature and login replaced.
  const old = newLog()
  const before = ps(`$r = Confirm-Signing -Signctl '' -Test { @{ Ok = $true; Message = 'signing works (x)' } } -Login { throw 'must not log in' }; [pscustomobject]$r ${result}`, { SIGNKEEPER_SIGNCTL: 'none', STANDIN_LOG: old })
  assert.equal(before.Ok, true)
  assert.equal(before.SignKeeper, null)
  // Tests that replace the test signature never reach SignKeeper, also where it is installed.
  const faked = ps(`$r = Confirm-Signing -Test { @{ Ok = $false; Reason = 'expired'; Message = 'x' } } -Login { throw 'must not log in' }; [pscustomobject]$r ${result}`, { SIGNKEEPER_SIGNCTL: standin, STANDIN_LOG: old })
  assert.equal(faked.Reason, 'expired')
  assert.deepEqual(calls(old), [])
})

// Invoke-StagedBuild: compile once per commit; a run that stopped at signing continues there.
test('the staged Windows build: a stop at signing keeps the compiled files, and the next run does not compile again', { skip }, () => {
  const root = mkdtempSync(join(tmpdir(), 'iskra-staged-'))
  try {
    const outputs = ['client/dist/index.html', 'desktop/dist/entry.js', 'desktop/build/server-win-x64/iskra-server.exe', 'desktop/build/server-win-x64/livekit-server.exe']
    const build = ({ commit = 'aaaaaaaaaaaaaaaa', compile = 0, pack = 0 } = {}) => ps(`
$log = [System.Collections.Generic.List[string]]::new()
$steps = @{
  Compile = { $log.Add('compile'); if (${compile} -eq 0) { foreach ($f in ${outputs.map(q).join(', ')}) { $p = Join-Path ${q(root)} $f; $null = New-Item -ItemType Directory -Force (Split-Path $p); Set-Content $p 'x' } }; ${compile} }
  SignServer = { $log.Add('sign server'); 0 }
  Package = { $log.Add('package'); ${pack} }
  Sidecar = { $log.Add('tunnel'); 0 }
}
$r = Invoke-StagedBuild -Root ${q(root)} -Version '2.0.0-alpha.99' -Commit '${commit}' -Steps $steps
[pscustomobject]@{ Ok = $r.Ok; Stage = $r.Stage; Code = $r.Code; Compiled = $r.Compiled; Steps = ($log -join ', ') } | ConvertTo-Json -Compress`)

    // First run: packaging stops (a refused signature). The compiled files are marked with the commit.
    const first = build({ pack: 1 })
    assert.deepEqual(first, { Ok: false, Stage: 'Package', Code: 1, Compiled: true, Steps: 'compile, sign server, package' })
    // Second run: no compile; it goes on from signing and finishes.
    const second = build()
    assert.deepEqual(second, { Ok: true, Stage: null, Code: null, Compiled: false, Steps: 'sign server, package, tunnel' })
    // Another commit, or a compiled file gone: compile again.
    assert.equal(build({ commit: 'bbbbbbbbbbbbbbbb' }).Steps, 'compile, sign server, package, tunnel')
    rmSync(join(root, outputs[2]))
    assert.equal(build({ commit: 'bbbbbbbbbbbbbbbb' }).Steps, 'compile, sign server, package, tunnel')
    // A failed compile leaves no mark and runs nothing after it.
    const failed = build({ commit: 'cccccccccccccccc', compile: 3 })
    assert.deepEqual(failed, { Ok: false, Stage: 'Compile', Code: 3, Compiled: false, Steps: 'compile' })
    assert.equal(build({ commit: 'cccccccccccccccc' }).Steps, 'compile, sign server, package, tunnel')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// sign.ps1 runs in Windows PowerShell, as prepare-server.mjs, build-sidecar.mjs and signctl-sign.cjs start it.
function signPs1(file, env) {
  const { PSModulePath: _, GITHUB_ACTIONS: __, ...base } = process.env
  return spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, '../desktop/scripts/sign.ps1'), file], { encoding: 'utf8', env: { ...base, ...env } })
}

test('sign.ps1 with SignKeeper: "signctl sign <file>"; a refused signature fails the build with the reason', { skip: skipWindows }, () => {
  const log = newLog()
  const signLog = join(dir, 'sign.log')
  const file = join(dir, 'my app.exe')
  writeFileSync(file, 'x')
  const ok = signPs1(file, { SIGNKEEPER_SIGNCTL: standin, STANDIN_LOG: log, ISKRA_SIGN_LOG: signLog })
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  assert.deepEqual(calls(log), [`sign ${file}`])
  const refused = signPs1(file, { SIGNKEEPER_SIGNCTL: standin, STANDIN_SIGN_FAIL: '1', ISKRA_SIGN_LOG: signLog, ISKRA_REQUIRE_SIGNING: '1' })
  assert.equal(refused.status, 1)
  assert.match(refused.stdout, /Signing failed: .*my app\.exe: .*the login ended and logging in again did not work\. \(signctl exit code 18\)/)
  assert.match(readFileSync(signLog, 'utf8'), /Signed .*my app\.exe\r?\n.*Signing failed: /)
})

test('electron-builder\'s signing step with SignKeeper (signctl-sign.cjs) signs through sign.ps1 and fails when a file is refused', { skip: skipWindows }, async () => {
  const hook = createRequire(import.meta.url)('../desktop/scripts/signctl-sign.cjs').default
  const log = newLog()
  const file = join(dir, 'Iskra-Setup.exe')
  writeFileSync(file, 'x')
  const saved = { ...process.env }
  try {
    Object.assign(process.env, { SIGNKEEPER_SIGNCTL: standin, STANDIN_LOG: log })
    await hook({ path: file, hash: 'sha256', isNest: false })
    assert.deepEqual(calls(log), [`sign ${file}`])
    process.env.STANDIN_SIGN_FAIL = '1'
    await assert.rejects(() => hook({ path: file, hash: 'sha256', isNest: false }))
  } finally {
    for (const k of ['SIGNKEEPER_SIGNCTL', 'STANDIN_LOG', 'STANDIN_SIGN_FAIL']) { if (k in saved) process.env[k] = saved[k]; else delete process.env[k] }
  }
})

// The release with SignKeeper builds in two steps (dist:compile, dist:package); without it, in one (dist). Both must
// build the same thing: only who signs differs.
test('npm run dist:compile + dist:package build what npm run dist builds', () => {
  const scripts = JSON.parse(readFileSync(join(here, '../desktop/package.json'), 'utf8')).scripts
  const steps = scripts.dist.split(' && ')
  const builder = steps.pop()
  assert.match(builder, /^electron-builder --win portable nsis --publish never$/)
  assert.equal(scripts['dist:package'], `${builder} -c.win.signtoolOptions.sign=./scripts/signctl-sign.cjs`)
  // Compiling signs nothing: the server is signed in its own step, so a stop at signing never costs a compile.
  assert.equal(scripts['dist:compile'], steps.join(' && ').replace('node scripts/prepare-server.mjs', 'cross-env ISKRA_UNSIGNED=1 node scripts/prepare-server.mjs'))
})

test('the SignKeeper scripts parse, also in Windows PowerShell where sign.ps1 runs', { skip }, () => {
  for (const f of ['../desktop/scripts/signkeeper.ps1', '../desktop/scripts/sign.ps1']) {
    const path = join(here, f)
    const errors = ps(`$e = $null; $null = [System.Management.Automation.Language.Parser]::ParseFile(${q(path)}, [ref]$null, [ref]$e); ConvertTo-Json -Compress -InputObject @($e | ForEach-Object { "$($_.Extent.StartLineNumber): $($_.Message)" })`)
    assert.deepEqual(errors, [], f)
    // Windows PowerShell reads a file without a byte order mark as ANSI: keep these two ASCII.
    assert.ok(!/[^\x00-\x7f]/.test(readFileSync(path, 'utf8')), `${f} has a non-ASCII character`)
  }
})
