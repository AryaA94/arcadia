VENV = .venv/bin

.PHONY: setup db db-reset api web test test-pg lint e2e build migrate-dry import-noise-floor

setup:            ## one-time install
	python3 -m venv .venv && $(VENV)/pip install -r backend/requirements-dev.txt
	npm install

db:               ## start the development Postgres (port 5433)
	docker compose up -d --wait db

db-reset:         ## wipe the development database and start fresh (dev data only)
	docker compose down -v && docker compose up -d --wait db

api:              ## API on :8000 (terminal 1)
	cd backend && ../$(VENV)/uvicorn app.main:get_app --factory --reload --port 8000 $(if $(wildcard .env.local),--env-file ../.env.local,)

web:              ## frontend on :5173 (terminal 2)
	npm run dev

test:             ## all tests (SQLite for the API, so no database needed)
	cd backend && ../$(VENV)/python -m pytest -q
	npm test
	npm run typecheck

test-pg:          ## API tests against the Postgres test database
	cd backend && TEST_DATABASE_URL=postgresql://arcadia:arcadia@localhost:5433/arcadia_test ../$(VENV)/python -m pytest -q

build:            ## production frontend build; the API then serves it on :8000
	npm run build

lint:             ## ruff (Python) and eslint (TypeScript)
	cd backend && ../$(VENV)/ruff check .
	npm run lint

e2e:              ## browser tests of the whole app: starts and stops its own server (needs `make build` and the dev database)
	./e2e/run.sh

migrate-dry:      ## rehearse the Westerndle migration: make migrate-dry SOURCE=postgresql://...
	cd backend && ../$(VENV)/python -m tools.migrate_westerndle --source "$(SOURCE)"

import-noise-floor: ## install the Noise Floor game: make import-noise-floor SRC=path/to/web/dist/index.html
	cd backend && ../$(VENV)/python -m tools.import_noise_floor "$(abspath $(SRC))"
