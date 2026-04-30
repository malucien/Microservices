const { execFileSync } = require("child_process");
const c = "ghostlayer-jaeger";
try {
  execFileSync("docker", ["rm", "-f", c], { stdio: "inherit" });
} catch {
  0;
}
