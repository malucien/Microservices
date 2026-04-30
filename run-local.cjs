const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");

const root = __dirname;
const libPath = path.join(root, "lib");
const servicesDir = path.join(root, "services");
const list = [
  "chaos-engine",
  "account-service",
  "payment-service",
  "fraud-service",
  "notification-service",
  "dashboard-service",
  "transaction-service",
  "auth-service",
  "api-gateway",
  "background-worker",
  "traffic-generator"
];

for (const name of list) {
  const d = path.join(servicesDir, name);
  const l = path.join(d, "lib");
  if (fs.existsSync(l)) {
    continue;
  }
  try {
    if (os.platform() === "win32") {
      fs.symlinkSync(libPath, l, "junction");
    } else {
      fs.symlinkSync(path.relative(d, libPath), l, "dir");
    }
  } catch (e) {
    console.error("Could not link lib for", name, (e && e.message) || e);
    process.exit(1);
  }
}

/* Use 3008 for gateway if 3000 is already taken on the host. */
const GWPORT = "3008";
const withJaeger = process.env.GL_WITH_JAEGER === "1" || process.env.GL_WITH_JAEGER === "true";
const base = {
  ...process.env,
  CHAOS_URL: "http://127.0.0.1:3010",
  DASHBOARD_URL: "http://127.0.0.1:3007",
  ACCOUNT_URL: "http://127.0.0.1:3002",
  FRAUD_URL: "http://127.0.0.1:3005",
  PAYMENT_URL: "http://127.0.0.1:3004",
  NOTIFY_URL: "http://127.0.0.1:3006",
  AUTH_URL: "http://127.0.0.1:3001",
  ACC_URL: "http://127.0.0.1:3002",
  TRAN_URL: "http://127.0.0.1:3003",
  GW: "http://127.0.0.1:" + GWPORT,
  TX: "http://127.0.0.1:3003",
  ACC2: "http://127.0.0.1:3002"
};
if (withJaeger) {
  delete base.OTEL_DISABLED;
  /* gRPC to a collector. Default matches this repo’s docker compose (collector OTLP gRPC on host 4317). For another stack use OTEL_EXPORTER_OTLP_TRACES_ENDPOINT (e.g. :14317). */
  base.OTEL_EXPORTER_OTLP_PROTOCOL = process.env.OTEL_EXPORTER_OTLP_PROTOCOL || "grpc";
  base.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT =
    process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ||
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT ||
    "http://127.0.0.1:4317";
  base.OTEL_EXPORTER_OTLP_INSECURE = process.env.OTEL_EXPORTER_OTLP_INSECURE || "true";
} else {
  base.OTEL_DISABLED = "1";
}

const kids = [];
function startOne(name) {
  const cwd = path.join(servicesDir, name);
  const r = path.join(cwd, "lib", "otel.js");
  const ex = { ...base, OTEL_SERVICE_NAME: name, PATH: process.env.PATH };
  if (name === "api-gateway") {
    ex.PORT = GWPORT;
  }
  const p = spawn(process.execPath, ["-r", r, "index.js"], {
    cwd,
    env: ex
  });
  p.stdout && p.stdout.on("data", (x) => process.stdout.write("[" + name + "] " + x));
  p.stderr && p.stderr.on("data", (x) => process.stderr.write("[" + name + "] " + x));
  p.on("exit", (c) => console.error(name, "exited", c));
  kids.push(p);
  return p;
}
list.forEach((name, i) => {
  setTimeout(() => startOne(name), i * 500);
});

function die() {
  for (const p of kids) {
    try {
      p.kill("SIGTERM");
    } catch (e) {
      0;
    }
  }
  setTimeout(() => process.exit(0), 400);
}
process.on("SIGINT", die);
process.on("SIGTERM", die);
setTimeout(
  () =>
    console.log(
      "\nServices: gateway http://127.0.0.1:" +
      GWPORT +
      "  dashboard http://127.0.0.1:3007  chaos http://127.0.0.1:3010 (" +
        (withJaeger
          ? "OTEL gRPC → " + (base.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || "collector") + " (this repo’s collector on host :4317; jaeger:up also :4317; override env for :14317 etc.)"
          : "OTEL off; set GL_WITH_JAEGER=1 and a collector, see OPENTELEMETRY.md") +
        ") Ctrl+C stops all.\n"
    ),
  list.length * 500 + 800
);
