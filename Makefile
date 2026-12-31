# Everything here runs against the local test bench, never the real hub.

COMPOSE := docker compose -f bench/docker-compose.yaml
BENCHCTL := python3 bench/benchctl.py

.PHONY: help bench bench-down bench-reset bench-logs reload press \
	lint lint-yaml lint-python lint-shell check smoke smoke-quick test \
	supplies-test supplies-replay \
	dev app-build app-lint app-test e2e

# One bench, one Docker project: targets must not run side by side (`make -j`).
.NOTPARALLEL:

help: ## Show this help
	@grep -E '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-15s %s\n", $$1, $$2}'

bench: ## Start the test bench at http://localhost:8123 (login bench / bench)
	@bench/prepare.sh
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
	@bench/prepare.sh
	$(COMPOSE) up -d --force-recreate
	@$(BENCHCTL) setup

press: ## Simulate a button: make press BUTTON=sofa PRESS=double
	@$(BENCHCTL) press $(BUTTON) $(PRESS)

# Needs yamllint, ruff and shellcheck on the PATH (README; CI pins the versions).
# The app has its own: make app-lint.
lint: lint-yaml lint-python lint-shell ## Lint: YAML, Python and shell

lint-yaml:
	yamllint --strict .

lint-python:
	ruff check bench supplies
	ruff format --check bench supplies

lint-shell:
	shellcheck bench/*.sh

check: ## Home Assistant config check: the hub config, then the bench config
	bench/check-config.sh hub
	bench/check-config.sh bench

# One check only: make smoke K=corridor (matches a check's name or an entity id).
smoke: reload smoke-quick ## Restart the bench, check the planned entities, run every scene and routine

smoke-quick: ## The same checks on the bench as it runs now, without the restart
	$(BENCHCTL) smoke $(if $(K),-k "$(K)")

# --- Household supplies (supplies/README.md) ---------------------------------

supplies-test: ## Tests of the supplies engine (no bench needed)
	python3 -m unittest discover -s supplies/tests -t .

# Your own file: make supplies-replay FILE=supplies/private/home.json GAP=7
FILE ?= supplies/examples/household.json
supplies-replay: ## Replay past grocery orders: what would the list have said?
	@python3 -m supplies $(FILE) $(if $(GAP),--gap $(GAP))

# --- The app ------------------------------------------------------------------

app/node_modules: app/package-lock.json
	cd app && npm ci
	@touch app/node_modules

dev: app/node_modules bench ## App dev server with hot reload, talking to the bench
	cd app && npm run dev

app-build: app/node_modules ## Type-check and build the app into app/dist
	cd app && npm run build

app-lint: app/node_modules ## App lint (Biome) and type-check
	cd app && npm run lint && npm run typecheck

app-test: app/node_modules ## App unit tests (includes: app matches docs/plan.md)
	cd app && npm test

e2e: app-build bench ## Browser tests: the built app, served by the bench
	cd app && npx playwright test

test: lint supplies-test check app-lint app-test smoke e2e ## Everything CI runs
