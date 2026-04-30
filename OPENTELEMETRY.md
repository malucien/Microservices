# OpenTelemetry: app → collector only

This app exports traces with the OpenTelemetry **Node SDK** using the **OTLP gRPC** trace exporter. The exporter target must be an **OpenTelemetry Collector** on that collector’s OTLP **gRPC** port (`otel-collector:4317` in-container in this repo’s compose; **14317:4317** on the host when another compose maps it that way).

**GhostLayer is not the React UI.** Port **13000** is the GhostLayer **dashboard** (Vite; typically `13000:3000`). Standard **OTLP/HTTP** `POST /v1/traces` is served by the **backend** API (often `8000:8000`), e.g. `http://backend:8000/v1/traces` from inside GhostLayer’s compose. The **collector** (not the Node app) forwards traces to that API. This repository documents only the **application → Microservices collector** hop; the **collector → GhostLayer** hop is `otlphttp` in `otel-collector-config.yaml`.

**With this repository’s `docker compose`:** Node service images set `OTEL_EXPORTER_OTLP_*=http://otel-collector:4317` in `Dockerfile.node`, and the `&otel` block matches. The SDK is preloaded with `NODE_OPTIONS=-r /app/lib/otel.js`. If a UI says “no traces,” generate HTTP traffic to the simulator, check **Jaeger** for spans, then the collector’s **export** to GhostLayer (and backend logs).

## Environment variables (standard)

| Variable | Purpose |
| -------- | ------- |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | Set to `grpc` (this app uses the gRPC exporter). |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Collector OTLP gRPC base URL (see below). |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | Optional; overrides the general endpoint for **traces** if set. |
| `OTEL_SERVICE_NAME` | `service.name` on the resource (e.g. `api-gateway`, `my-api`); each process should be distinct. |
| `OTEL_EXPORTER_OTLP_INSECURE` | Often set to `true` for `http://` endpoints without TLS (e.g. local/dev). The SDK’s gRPC client follows OpenTelemetry environment conventions. |
| `OTEL_DISABLED` | Set to `1` to disable the SDK (used by the local runner when not exporting). |

`service.name` is set from `OTEL_SERVICE_NAME` in `lib/otel.js` (resource attribute `service.name`).

## Where the collector URL depends (Node → collector)

1. **Another stack maps the collector gRPC on the host (e.g. 14317→4317)**  
   `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:14317` (adjust to your mapping).

2. **This app’s container on the same network as a collector**  
   `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4317` (in-container **4317**, not the host’s **14317**).

3. **This app in Docker, collector on the host**  
   e.g. `http://host.docker.internal:4317` or `http://host.docker.internal:14317` depending on publish.

4. **This repository’s `docker compose`**  
   - Inside the project: `http://otel-collector:4317` (in `&otel` + `Dockerfile.node`).  
   - From the host: `http://127.0.0.1:4317` (this compose maps `4317:4317`).

**Do not** point the Node gRPC trace exporter at GhostLayer’s **dashboard** (`:13000`) or at **`/v1/traces` on the wrong port**. The Node app talks only to **this** OpenTelemetry collector; the collector’s `otlphttp` export targets the GhostLayer **backend** OTLP URL (default in this repo: `http://host.docker.internal:8000/v1/traces` when the backend is published on the host at **8000**).

## How processes load the SDK

- **Local (`npm start` / `node run-local.cjs`)** — `node -r ./lib/otel.js index.js` (OTEL before Express).
- **Docker (`Dockerfile.node`)** — `NODE_OPTIONS=-r /app/lib/otel.js`.

## Generating traffic

- Use instrumented **HTTP** routes: gateway on `3000` (compose) or `3008` (`run-local`), e.g. `GET /health`, `/meta`, `/balance`, `/transfer`.
- **Automatic** instrumentation: HTTP, Express, etc. via `@opentelemetry/auto-instrumentations-node` (tunable with `OTEL_NODE_*_INSTRUMENTATIONS`).
- **Manual** API: e.g. `transaction-service` uses `trace` / `SpanStatusCode` on `/execute`.

## Optional verification

- **Jaeger (this repo):** `http://localhost:16686` (or another mapped port in your environment).
- **GhostLayer UI:** e.g. `http://localhost:13000` — **browser only**; it does not receive OTLP from the collector.
- **GhostLayer OTLP:** backend `POST /v1/traces` on port **8000** (e.g. `http://localhost:8000` from the host when `8000:8000` is published).

## Troubleshooting: Jaeger has traces, GhostLayer does not

1. **Split the path**  
   - **gRPC to Jaeger works** → the Microservices collector is receiving traces and the Jaeger leg is fine.  
   - **ghostlayer leg** = this repo’s `otlphttp/ghostlayer` → GhostLayer’s **backend** `…/v1/traces` (not **:13000**). Focus on `traces_endpoint`, network reachability, and backend logs—not on the Node SDK → `otel-collector:4317` step if Jaeger already shows data.

2. **Correct `traces_endpoint`**  
   - From this **Microservices** collector on the host, with GhostLayer’s **backend** on the host at **8000:** `http://host.docker.internal:8000/v1/traces` (default in `otel-collector-config.yaml`).  
   - If this collector were on the **same** Docker network as GhostLayer: `http://backend:8000/v1/traces` (service name may match GhostLayer’s compose).  
   - If the FastAPI route for OTLP changes, update **only** `otlphttp/ghostlayer.traces_endpoint` to the new full URL and recreate `otel-collector`.

3. **Reachability**  
   `extra_hosts: host.docker.internal:host-gateway` in this repo’s `docker-compose` helps Linux reach the host. `13000` is the wrong target for OTLP; use the **API** port (**8000** in the typical GhostLayer compose).

4. **Collector logs**  
   `docker logs <otel-collector-container>` for `otlphttp` export errors (connection refused, 404, 415, 400).

5. **Format** — standard OTLP/HTTP for `/v1/traces` (protobuf or JSON per spec). GhostLayer accepts standard OTLP on that route.

## Related files

- `lib/otel.js` — SDK bootstrap, gRPC trace exporter, `OTEL_SERVICE_NAME` resource.  
- `.env.example` — copy into `.env` and adjust for your environment.  
- `otel-collector-config.yaml` — receiver + export to Jaeger and GhostLayer **backend** OTLP.
