// electron-builder's Windows signing step in a release with SignKeeper (npm run dist:package, started by
// scripts/release-windows.ps1; not run by hand): -c.win.signtoolOptions.sign points here, so electron-builder hands
// every file it would sign with signtool (the app, the executables in resources, the uninstaller, the installer, the
// portable exe) to sign.ps1 instead, which calls "signctl sign" (docs/ci-cd.md, "SignKeeper"). A file that can't be
// signed fails the build: nothing ships unsigned.
//
// Why packaging and signing stay one electron-builder run (repeated whole after a stop at signing, while the compiled
// files are kept): electron-builder 26 signs the app while it packs it. Its --prepackaged option skips packing and
// signing of the app, and a --dir build (packing only) doesn't write resources/app-update.yml, so installers built
// from a --dir folder couldn't update themselves. The update files (latest.yml, the blockmap) are computed from the
// signed installer, so they can't be made before signing either.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

exports.default = async function signWithSignKeeper(configuration) {
  // Without PowerShell 7's module path, so Windows PowerShell loads its own certificate cmdlets (as prepare-server.mjs).
  const { PSModulePath: _, ...env } = process.env
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, 'sign.ps1'), configuration.path], {
    stdio: 'inherit',
    env: { ...env, ISKRA_REQUIRE_SIGNING: '1' },
  })
}
