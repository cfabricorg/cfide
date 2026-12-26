#!/bin/sh
set -eu

CFABRIC=${CFABRIC:-$(command -v cfabric || true)}
: "${CFABRIC:?Set CFABRIC to the absolute path of a built compiler}"
# Keep compiler diagnostics and LSP paths consistent on symlinked macOS temp dirs.
TMPDIR=$(cd "${TMPDIR:-/tmp}" && pwd -P)
export CFABRIC TMPDIR

npm run build
npm test
node tests/inspector-browser.mjs
node tests/editor-browser.mjs
node tests/browser.mjs
if [ -f dist/toolchain/root.img.gz ]; then
  node tests/vm-browser.mjs
else
  echo 'VM tests skipped. Prepare public/toolchain with vm/prepare.sh to include them.'
fi
