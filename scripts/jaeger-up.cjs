/* Start all-in-one Jaeger (OTLP 4317 + UI 16686). */
const { execFileSync, spawnSync } = require("child_process");
const c = "ghostlayer-jaeger";
const img = "jaegertracing/all-in-one:1.57.0";
const d = spawnSync("docker", ["version"], { encoding: "utf8" });
if (d.error || d.status !== 0) {
  console.error("Docker is not available. Install Docker Desktop, then: npm run jaeger:up");
  process.exit(1);
}
try {
  execFileSync("docker", ["rm", "-f", c], { stdio: "ignore" });
} catch {
  0;
}
try {
  execFileSync("docker", ["run", "-d", "--name", c, "-p", "16686:16686", "-p", "4317:4317", "-e", "COLLECTOR_OTLP_ENABLED=true", img], { stdio: "inherit" });
} catch (e) {
  console.error((e && e.message) || e);
  process.exit(1);
}
console.log("\nJaeger UI: http://127.0.0.1:16686 (OTLP gRPC on this container: 4317 on the host).");
console.log("Export: GL_WITH_JAEGER=1 and OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:4317 (this Jaeger) — or 14317 if you use a GhostLayer collector, see OPENTELEMETRY.md.\n");
