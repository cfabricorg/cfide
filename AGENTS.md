# Local verification

GitHub Actions builds and publishes the site. Run the tests locally before
finishing changes and before pushing. Do not push with failing checks.

- Use Node.js 22 or newer. Run `npm ci` on a fresh checkout or after dependency changes.
- Build CFabric and cfpkg together with `make -C /path/to/cfabric -j2 cfabric cfpkg CF_RT_HTTP=0`.
  Set `CFABRIC` to the absolute path of the resulting cfabric executable, or put it on PATH.
- Run `npx playwright install chromium` or set `CHROMIUM_PATH` to a local Chromium executable.
- Run `make check` (or `npm run check`) from the repository root. This builds the site and runs
  the unit, compiler, inspector and browser tests, including live builds.
- For changes affecting the guest, VM integration, target presets or offline
  package, and before releases, prepare the guest with `vm/prepare.sh` on Linux
  before running `npm run check`. The command runs the VM browser suite when
  the guest is present. A skipped VM suite is insufficient for those changes.

Report any skipped or blocked checks and their reasons.
