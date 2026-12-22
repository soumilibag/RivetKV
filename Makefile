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

LAB_COMPOSE = docker compose -p rivetkv-cluster -f compose.cluster.yaml -f compose.lab.yaml
.PHONY: lab-up lab-controller lab-down benchmark-json raft-stress benchmark-matrix
lab-up:
	$(LAB_COMPOSE) build node1
	$(LAB_COMPOSE) up -d --no-build --wait

lab-controller:
	RIVETKV_LAB=1 python3 -B scripts/lab.py

lab-down:
	$(LAB_COMPOSE) down

raft-stress: build
	python3 -B scripts/test_history.py
	python3 -B scripts/raft_stress.py $(STRESS_FLAGS)

benchmark-matrix: build
	python3 -B scripts/benchmark_matrix.py $(BENCH_FLAGS)

benchmark-json: build
	python3 -B scripts/benchmark.py $(BENCH_FLAGS)
