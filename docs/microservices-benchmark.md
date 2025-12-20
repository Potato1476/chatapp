# Microservices Benchmark Guide

This guide walks through preparing the microservices deployment, running the k6 load test, and capturing the metrics required for the monolith vs. microservices comparison. Follow the steps in order; everything below assumes you work from the project root (`chat-app-react-nodejs`).

## 1. Prerequisites

1. Install Docker & Docker Compose v2.
2. Install k6 locally (`brew install k6`) **or** use the `grafana/k6` container that is already wired via `docker-compose.micro.yml`.
3. Seed MongoDB with a realistic dataset (at least a few hundred users) so that friend lists and chat history are non-empty. Use your existing seed scripts or import fixtures before starting the benchmark.
4. Populate `loadtests/data/users.csv` with credentials for the accounts that k6 should exercise. Each row must contain `username,password,target` where `target` is the preferred chat partner username.

## 2. Start the Microservices Stack

```bash
# Build and launch services plus load balancer
COMPOSE_FILE=docker-compose.yml:docker-compose.micro.yml \
docker compose up -d --build \
  --scale auth-service=2 \
  --scale user-service=2 \
  --scale chat-service=2

# Confirm containers are healthy
docker compose ps

# Optional: warm caches and verify APIs manually
curl http://localhost/api/auth/login -X POST -H 'Content-Type: application/json' \
  -d '{"username":"loadtest01@example.com","password":"Passw0rd!"}'
```

Notes:
- The extra compose file only adds the `k6` service so you can later run `docker compose run --rm k6 ...` without installing k6 locally.
- Scale counts above are the starting point; you can raise them at runtime to evaluate horizontal scaling.

## 3. Run the Baseline k6 Scenario

You can execute k6 either locally or through Docker. The Docker approach keeps dependencies isolated:

```bash
# From repo root
COMPOSE_FILE=docker-compose.yml:docker-compose.micro.yml \
docker compose run --rm \
  -e BASE_URL=http://nginx \
  k6 run microservices/loadtest.js \
  --summary-export results/micro-baseline.json \
  --vus 50 --duration 2m
```

Key points:
- `BASE_URL` defaults to `http://localhost` for local runs. When running inside Docker, point it at `http://nginx` so traffic stays on the Compose network.
- Adjust `--vus` and `--duration` per test phase (e.g., 50/2m baseline, 100/3m stress, 200/3m saturation).
- The script already exercises login → friend list → send message → fetch message history. Metrics collected: `micro_login_duration`, `micro_friends_duration`, `micro_message_duration`, `micro_fetch_duration`, and aggregate flow counters/error rate.

Optionally stream stats to a dashboard:

```bash
k6 run microservices/loadtest.js --summary-export results/run.json --out json=results/run-stream.json
```

## 4. Scaling & Throughput Experiments

1. **Scale-Out Test**
   ```bash
   docker compose up -d --scale auth-service=4 --scale user-service=4 --scale chat-service=4
   ```
   Immediately re-run the same k6 workload. Compare TPS (`http_reqs/s`), average latency, and P95 latency against the 2-replica baseline to verify near-linear throughput gains.

2. **Runtime Scale Adjustment**
   While a k6 test is running, add or remove replicas to observe stabilization time:
   ```bash
   docker compose up -d --scale chat-service=5
   docker compose up -d --scale chat-service=3
   ```
   Record timestamps and correlate with k6 metrics to estimate recovery time.<br>
   > Tip: `docker compose ps --format '{{.Name}} {{.State}}'` is handy for tracking container churn.

## 5. Failover Drill

1. Start a sustained test (e.g., `--vus 100 --duration 5m`).
2. During the steady state, stop a single replica:
   ```bash
   docker compose stop chat-service-1
   ```
3. Observe k6 output for temporary error spikes and note the recovery time reported by `http_req_failed` or custom error metrics.
4. Restart/replace the replica:
   ```bash
   docker compose up -d --scale chat-service=2
   ```
5. Document downtime (ideally <2s perceived by clients) and throughput degradation relative to the baseline.

## 6. Resource Tracking

- Run `docker stats --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'` while each test executes. Save snapshots per phase.
- If Prometheus is available, point it to each container or the Docker daemon and capture CPU/RAM graphs. Otherwise, `docker stats` logs give enough evidence of load distribution across replicas.

## 7. Result Collection Checklist

- k6 summary files (`results/*.json`) for each replica count and failover scenario.
- Notes on throughput changes when scaling from 2 → 4 → 5 replicas.
- Error/recovery timings from failover drill.
- `docker stats` snapshots or Prometheus exports showing CPU/RAM balance between replicas.
- Any observations related to caching (e.g., Redis hits) and MongoDB behavior when throughput increases.

Once the microservices measurements are complete, you can reuse the exact k6 script and commands for the monolith baseline by pointing `BASE_URL` to the monolith gateway. Keep the same datasets to ensure comparability.
