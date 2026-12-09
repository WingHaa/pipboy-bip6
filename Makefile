COMPOSE := docker compose

.PHONY: sim sim-build build preview shell logs sim-clean

## Start the simulator (window opens on your display)
sim:
	xhost +local: >/dev/null 2>&1 || true
	$(COMPOSE) up -d simulator

## Build/rebuild the simulator image
sim-build:
	$(COMPOSE) build

## Build the watchface with zeus-cli (inside the sim container)
build:
	$(COMPOSE) exec -w /project simulator zeus build

## Build + push the watchface to the running simulator (prints login URL if zeus asks)
preview:
	@bash -c 'last=""; \
		( while sleep 2; do \
			url=$$(docker compose exec -T simulator tail -1 /var/log/zeus-open.log 2>/dev/null); \
			if [ -n "$$url" ] && [ "$$url" != "$$last" ]; then last="$$url"; \
				echo ""; echo "🔑 LOGIN NEEDED — open in your HOST browser:"; echo "$$url"; \
				echo "   (log in; zeus continues on its own, otherwise rerun make preview)"; \
			fi; done ) & WATCHER=$$!; \
		docker compose exec -T -w /project simulator zeus preview; RC=$$?; \
		kill $$WATCHER 2>/dev/null; exit $$RC'

## Build + render the watchface in the running simulator (live reload debug loop)
dev:
	$(COMPOSE) exec -w /project simulator zeus dev -t "Amazfit Bip 6"

## Shell inside the sim container (project mounted at /project)
shell:
	$(COMPOSE) exec -w /project simulator bash

## Log in to Zepp: open the printed URL in your HOST browser
login:
	docker compose exec -T simulator sh -c 'rm -f /var/log/zeus-open.log'
	docker compose exec -d simulator sh -c 'zeus login > /tmp/zeus-login.log 2>&1'
	sleep 4
	@echo "\nOpen this URL in your host browser and log in (container shares host network, callback reaches zeus):"
	@docker compose exec -T simulator cat /var/log/zeus-open.log 2>/dev/null || (echo "no URL yet, retry in a few seconds: make login-url")
	@echo "Waiting for login to finish (Ctrl-C to cancel)..."
	@docker compose exec -T simulator sh -c 'while pgrep -f "zeus login" >/dev/null 2>&1; do sleep 2; done; tail -2 /tmp/zeus-login.log'

## Re-print the login URL if you missed it
login-url:
	@docker compose exec -T simulator cat /var/log/zeus-open.log 2>/dev/null || echo "no URL yet"

## Follow simulator logs
logs:
	$(COMPOSE) logs -f simulator

## Stop and remove containers, volumes (firmware cache) and image
sim-clean:
	$(COMPOSE) down --rmi local -v
