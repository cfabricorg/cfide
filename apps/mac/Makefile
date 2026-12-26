# Bundle the cfide web app into a native macOS .app.
#
#   make -f apps/mac/Makefile          # build build/cfide.app
#   make -f apps/mac/Makefile run      # build and launch
#
# Prereqs: `npm run build` (dist/) and `make -C toolchain-source cfabric cfpkg`.

REPO    := $(abspath $(dir $(lastword $(MAKEFILE_LIST)))/../..)
APP     := $(REPO)/build/cfide.app
CFABRIC ?= $(REPO)/toolchain-source/cfabric
CFPKG   ?= $(dir $(CFABRIC))cfpkg
DIST    := $(REPO)/dist

.PHONY: all clean run check

all: $(APP)/Contents/MacOS/cfide

# Regenerate the .icns from icon.svg (needs rsvg-convert + sips + iconutil).
$(REPO)/apps/mac/cfide.icns: $(REPO)/apps/mac/icon.svg
	@tmp=$$(mktemp -d); \
	rsvg-convert -w 1024 -h 1024 $< -o $$tmp/i.png; \
	mkdir -p $$tmp/c.iconset; \
	for s in 16 32 128 256 512; do \
	  sips -z $$s $$s $$tmp/i.png --out $$tmp/c.iconset/icon_$${s}x$${s}.png >/dev/null; \
	  sips -z $$((s*2)) $$((s*2)) $$tmp/i.png --out $$tmp/c.iconset/icon_$${s}x$${s}@2x.png >/dev/null; \
	done; \
	iconutil -c icns $$tmp/c.iconset -o $@; \
	rm -rf $$tmp; \
	echo "icon: $@"

$(APP)/Contents/MacOS/cfide: $(REPO)/apps/mac/cfide_mac.m $(REPO)/apps/mac/Info.plist $(REPO)/apps/mac/cfide.icns $(wildcard $(DIST)/index.html $(CFABRIC) $(CFPKG))
	@test -f $(DIST)/index.html || { echo "error: dist/ missing; run: npm run build"; exit 1; }
	@test -x $(CFABRIC) || { echo "error: cfabric missing; run: make -C toolchain-source"; exit 1; }
	@test -x $(CFPKG) || { echo "error: cfpkg missing; run: make -C toolchain-source"; exit 1; }
	rm -rf $(APP)
	mkdir -p $(APP)/Contents/MacOS $(APP)/Contents/Resources
	# web app
	cp -R $(DIST)/. $(APP)/Contents/Resources/dist/
	# server + its deps (server imports ../dist and ./build.mjs, ./lsp.mjs)
	cp -R $(REPO)/server $(APP)/Contents/Resources/server
	# server/ imports ../src/{project,diagnostics,targets,r2,lsp}.js
	cp -R $(REPO)/src $(APP)/Contents/Resources/src
	mkdir -p $(APP)/Contents/Resources/node_modules
	cp -R $(REPO)/node_modules/fflate $(APP)/Contents/Resources/node_modules/
	# bundled compiler
	mkdir -p $(APP)/Contents/Resources/bin
	cp $(CFABRIC) $(APP)/Contents/Resources/bin/cfabric
	cp $(CFPKG) $(APP)/Contents/Resources/bin/cfpkg
	cp $(dir $(CFABRIC))libcfabric.dylib $(APP)/Contents/Resources/bin/ 2>/dev/null || true
	cp $(REPO)/apps/mac/Info.plist $(APP)/Contents/Info.plist
	cp $(REPO)/apps/mac/cfide.icns $(APP)/Contents/Resources/cfide.icns
	# host binary
	clang -O2 -fobjc-arc \
	  -o $(APP)/Contents/MacOS/cfide \
	  $(REPO)/apps/mac/cfide_mac.m \
	  -framework Cocoa -framework WebKit
	# ad-hoc signature so the bundle launches locally
	codesign --force --deep --sign - $(APP) 2>/dev/null || \
	  echo "warning: codesign failed; the app may need a manual trust step"
	@echo "built $(APP)"

check:
	@test -f $(DIST)/index.html   && echo "ok: dist/"     || echo "MISSING dist/"
	@test -x $(CFABRIC)           && echo "ok: cfabric"   || echo "MISSING cfabric"
	@test -x $(CFPKG) && echo "ok: cfpkg" || echo "MISSING cfpkg"
	@command -v node >/dev/null   && echo "ok: node"      || echo "MISSING node"

run: all
	open $(APP)

clean:
	rm -rf $(REPO)/build/cfide.app
