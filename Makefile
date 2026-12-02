# Everything here runs against the local test bench, never the real hub.

COMPOSE := docker compose -f bench/docker-compose.yaml
BENCHCTL := python3 bench/benchctl.py

.PHONY: help bench bench-down bench-reset bench-logs reload press lint check smoke test

help: ## Show this help
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'

bench: ## Start the test bench at http://localhost:8123 (login bench / bench)
	@mkdir -p bench/.run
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
	@mkdir -p bench/.run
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

test: lint check smoke ## Everything CI runs
