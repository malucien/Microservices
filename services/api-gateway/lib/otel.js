/* eslint-disable no-undef */
/**
 * OpenTelemetry Node SDK: OTLP over **gRPC** to an OpenTelemetry Collector (not the GhostLayer HTTP API).
 * The app never sends OTLP to GhostLayer’s API for traces (backend :8000 /v1/traces) — use the collector; see otel-collector-config.yaml
 * (compose / Dockerfile: gRPC to http://otel-collector:4317; from the host: http://127.0.0.1:4317 when this repo’s collector is up).
 * Configure via OTEL_EXPORTER_OTLP_ENDPOINT and OTEL_EXPORTER_OTLP_PROTOCOL=grpc; see OPENTELEMETRY.md
 */
if (process.env.OTEL_DISABLED === "1") {
  function noop() {}
  process.on("SIGTERM", noop);
  process.on("SIGINT", () => process.exit(0));
} else {
  const { NodeSDK } = require("@opentelemetry/sdk-node");
  const { getNodeAutoInstrumentations } = require("@opentelemetry/auto-instrumentations-node");
  const { OTLPTraceExporter } = require("@opentelemetry/exporter-trace-otlp-grpc");
  const { Resource } = require("@opentelemetry/resources");
  const { SEMRESATTRS_SERVICE_NAME } = require("@opentelemetry/semantic-conventions");

  // Spec order: signal-specific, then general (OTLP 1.x). Docker images set http://otel-collector:4317 in Dockerfile.
  // No-env fallback: this repo’s compose publishes the collector gRPC on host 4317; override for other stacks (e.g. 14317).
  const endpoint =
    process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ||
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT ||
    "http://127.0.0.1:4317";
  // This build uses the gRPC trace exporter; keep protocol explicit in env for tools/docs (see .env.example).
  const _proto = (process.env.OTEL_EXPORTER_OTLP_PROTOCOL || process.env.OTEL_EXPORTER_OTLP_TRACES_PROTOCOL || "grpc")
    .toString()
    .toLowerCase();
  if (_proto && _proto !== "grpc") {
    console.warn(
      "[otel] This process uses the OTLP **gRPC** trace exporter. Set OTEL_EXPORTER_OTLP_PROTOCOL=grpc. Other values are not applied here."
    );
  }
  const name = process.env.OTEL_SERVICE_NAME || "ghostlayer-simulator";
  const resourceAttrs = { [SEMRESATTRS_SERVICE_NAME]: name };
  if (name === "chaos-engine" || process.env.OTEL_SERVICE_ROLE === "chaos") {
    resourceAttrs["service.role"] = "chaos";
  }
  const resource = new Resource(resourceAttrs);
  const traceExporter = new OTLPTraceExporter({ url: endpoint });
  const sdk = new NodeSDK({
    resource,
    traceExporter,
    instrumentations: [
      getNodeAutoInstrumentations({
        "@opentelemetry/instrumentation-http": {
          /* Avoid duplicate “server” work on trivial probes; do not remove HTTP instrumentation. */
          ignoreIncomingRequestHook: (req) => (req.url && req.url.split("?")[0] === "/health") || false,
          /* Chaos polling is non-business; omit client spans to reduce merged TCP_CONNECT noise in traces. */
          ignoreOutgoingRequestHook: (req) => {
            try {
              const host = (req.host || req.hostname || "").split(":")[0];
              return host === "chaos-engine" || String(req.host || "").startsWith("chaos-engine");
            } catch {
              return false;
            }
          }
        }
      })
    ]
  });
  sdk.start();

  function shutdown() {
    sdk
      .shutdown()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
