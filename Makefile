.PHONY: build test test-race benchmark vet up down smoke
build:
	go build -o bin/rivetkv ./cmd/rivetkv
	go build -o bin/rivetctl ./cmd/rivetctl

test:
	go test ./...

test-race:
	go test -race ./...

benchmark:
	go test -run '^$$' -bench . -benchmem ./internal/storage

vet:
	go vet ./...

up:
	docker compose up --build -d --wait

down:
	docker compose down

smoke: build
	bash scripts/smoke.sh
