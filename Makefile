.PHONY: help setup dev check test validate build hooks icons clean

.DELETE_ON_ERROR:

help: ## Show this help
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

export ICON

setup: ## Install dependencies and verify build
	bun install --frozen-lockfile
	bun run build

dev: ## Start Vite dev server on :5173
	bun run dev

check: ## Run TypeScript typecheck
	bun run check

test: ## Run Vitest test suite
	bun run test

validate: ## Validate all puzzle JSON files in puzzles/
	bun run validate --all

build: ## Build static PWA bundle into build/
	bun run build

hooks: ## Enable the git pre-commit puzzle validator hook
	bun run setup-hooks

icons: ## Regenerate PWA icons from a square PNG >= 512x512 (ICON=path/to/icon.png)
	@test -n "$${ICON}" || { echo "Usage: make icons ICON=path/to/icon.png" >&2; exit 1; }
	@python3 -B scripts/render-icons.py -- "$${ICON}"

clean: ## Remove build artifacts
	rm -rf build
