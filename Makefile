SHELL := /bin/zsh

ENV ?= .env

.PHONY: up build down restart ps logs node-logs fastapi-logs admin-logs db psql clean

up:
	docker compose --env-file $(ENV) up -d --remove-orphans

build:
	docker compose --env-file $(ENV) build

down:
	docker compose --env-file $(ENV) down -v

restart:
	docker compose --env-file $(ENV) up -d --remove-orphans --build

ps:
	docker compose ps

logs:
	docker compose logs -f

node-logs:
	docker compose logs -f node

fastapi-logs:
	docker compose logs -f fastapi

admin-logs:
	docker compose logs -f admin

psql:
	docker compose exec -e PGPASSWORD=$$(grep POSTGRES_PASSWORD $(ENV) | cut -d= -f2) postgres psql -U $$(grep POSTGRES_USER $(ENV) | cut -d= -f2) -d $$(grep POSTGRES_DB $(ENV) | cut -d= -f2)

clean:
	docker compose down -v --remove-orphans
	docker system prune -f