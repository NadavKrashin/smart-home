# Everything here runs against the local test bench, never the real hub.

COMPOSE := docker compose -f bench/docker-compose.yaml
BENCHCTL := python3 bench/benchctl.py

.PHONY: help bench bench-down bench-reset bench-logs reload press lint check smoke test \
	dev app-build app-test e2e

help: ## Show this help
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'

bench: ## Start the test bench at http://localhost:8123 (login bench / bench)
	@mkdir -p bench/.run app/dist
	$(COMPOSE) up -d
	@$(BENCHCTL) setup

bench-down: ## Stop the bench (keeps its state)
	$(COMPOSE) down

bench-reset: ## Stop the bench and wipe its state
	$(COMPOSE) down
	rm -rf bench/.run

bench-logs: ## Follow the bench's Home Assistant log
	$(COMPOSE) logs -f

reload: ## (Re)start the bench so it picks up YAML changes
	@mkdir -p bench/.run app/dist
	$(COMPOSE) up -d --force-recreate
	@$(BENCHCTL) setup

press: ## Simulate a button: make press BUTTON=sofa PRESS=double
	@$(BENCHCTL) press $(BUTTON) $(PRESS)

lint: ## yamllint over the repo
	yamllint --strict .

check: ## Home Assistant config check: the hub config, then the bench config
	bench/check-config.sh hub
	bench/check-config.sh bench

smoke: reload ## Restart the bench, check every planned entity exists and responds
	$(BENCHCTL) smoke

# --- The app ------------------------------------------------------------------

app/node_modules: app/package-lock.json
	cd app && npm ci
	@touch app/node_modules

dev: app/node_modules bench ## App dev server with hot reload, talking to the bench
	cd app && npm run dev

app-build: app/node_modules ## Type-check and build the app into app/dist
	cd app && npm run build

app-test: app/node_modules ## App unit tests (includes: app matches docs/plan.md)
	cd app && npm test

e2e: app-build bench ## Browser tests: the built app, served by the bench
	cd app && npx playwright test

test: lint check app-test smoke e2e ## Everything CI runs
