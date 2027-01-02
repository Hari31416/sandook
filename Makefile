.DEFAULT_GOAL := help
# Where to deploy. Copy .env.example to .env.
-include .env
.PHONY: help setup dev run build deploy deploy-habits format format-check lint typecheck test test-browser test-e2e test-models check hooks pre-commit

help: ## Show the targets
	@grep -E '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  %-13s %s\n", $$1, $$2}'

setup: ## Install dependencies and git hooks
	pnpm install
	$(MAKE) hooks

dev: ## Run the shell on the fake core
	pnpm --filter @sandook/shell run dev

run: ## Build and run the shell on the real core
	pnpm --filter @sandook/shell run build && pnpm --filter @sandook/shell run preview

build: ## Build the shell and publishable packages
	pnpm run build

deploy: ## Build the shell and put it on SANDOOK_DOMAIN (needs `wrangler login`)
	@test -n "$(SANDOOK_DOMAIN)" || { echo "Set SANDOOK_DOMAIN in .env (see .env.example)"; exit 1; }
	pnpm --filter @sandook/shell run build && cd apps/shell && wrangler deploy --domain $(SANDOOK_DOMAIN)

deploy-habits: ## Build the habit tracker and put it on HABITS_DOMAIN
	@test -n "$(HABITS_DOMAIN)" || { echo "Set HABITS_DOMAIN in .env (see .env.example)"; exit 1; }
	pnpm --filter @sandook/example-plugin run build && cd plugins/example && wrangler deploy --domain $(HABITS_DOMAIN)

format: ## Format all files
	pnpm run format

format-check:
	pnpm run format:check

lint: ## Lint, including the import boundaries
	pnpm run lint

typecheck: ## Type-check every package
	pnpm run typecheck

test: ## Run the tests once
	pnpm run test

test-browser: ## Run the browser tests on the installed Chrome
	pnpm exec vitest run --config tests/plugins/vitest.config.ts

test-e2e: ## Run the end-to-end tests of the built shell on the installed Chrome
	pnpm exec vitest run --config tests/e2e/vitest.config.ts

test-models: ## Run the real OCR models in the installed Chrome (downloads 60 MB once)
	pnpm exec vitest run --config tests/models/vitest.config.ts

check: ## Format check, lint, type-check, then test, on at most 6 cores
	$(MAKE) -j3 format-check lint typecheck
	$(MAKE) test

hooks: ## Install the pre-commit hooks
	uvx pre-commit install

pre-commit: ## Run every hook on all files
	uvx pre-commit run --all-files
