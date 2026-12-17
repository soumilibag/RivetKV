.PHONY: build test test-race benchmark vet up down smoke cluster-up cluster-down cluster-test
build:
	go build -o bin/rivetkv ./cmd/rivetkv
	go build -o bin/rivetctl ./cmd/rivetctl
	go build -o bin/reshard ./cmd/reshard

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

cluster-up:
	docker compose -f compose.cluster.yaml build node1
	docker compose -f compose.cluster.yaml up --no-build -d --wait

cluster-down:
	docker compose -f compose.cluster.yaml down

cluster-test: build
	python3 scripts/cluster_test.py
