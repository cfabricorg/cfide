.PHONY: all deps build dev start mac unit test check guest clean help

all: build

deps: node_modules/.package-lock.json

node_modules/.package-lock.json: package.json package-lock.json
	npm ci

build: deps
	npm run build

dev: deps
	npm run dev

start: build
	npm start

mac: build
	$(MAKE) -f apps/mac/Makefile run

unit: deps
	npm test

test: check

check: deps
	npm run check

guest: deps
	sh vm/prepare.sh

clean:
	rm -rf dist

help:
	@echo 'make [build]    Install dependencies as needed and build dist/'
	@echo 'make dev        Start Vite'
	@echo 'make start      Build and start the local compiler bridge'
	@echo 'make mac        Build and launch the macOS app'
	@echo 'make unit       Run Node tests (compiler integration with CFABRIC)'
	@echo 'make test       Run all local checks (alias for make check)'
	@echo 'make guest      Prepare the Linux guest (see doc/build.md)'
	@echo 'make clean      Remove dist/'
