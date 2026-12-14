import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import nextEnv from "@next/env";
import { startLocalLimiter } from "./local-rate-limit.mjs";

// Preserve the configured backend URL and shared token before setting local defaults.
nextEnv.loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
const { values } = parseArgs({
  options: {
    port: { type: "string", default: "3000" },
    dir: { type: "string", default: ".next" },
  },
});
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Choose a valid local port");
const relative = path.relative(process.cwd(), path.resolve(values.dir));
if (relative.startsWith("..") || path.isAbsolute(relative))
  throw new Error("The build must be inside this project");
await access(path.join(values.dir, "BUILD_ID")).catch(() => {
  throw new Error(
    "Build first with npm run build, or pass --dir with a completed build directory",
  );
});
const limiter = await startLocalLimiter();
const child = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    String(port),
  ],
  {
    stdio: "inherit",
    windowsHide: true,
    env: {
      ...process.env,
      CIVIC_DIST_DIR: values.dir,
      APP_ORIGIN: `http://127.0.0.1:${port}`,
      AI_SERVICE_URL: process.env.AI_SERVICE_URL || "http://127.0.0.1:8000",
      OPENAI_API_KEY: "",
      UPSTASH_REDIS_REST_URL: limiter.url,
      UPSTASH_REDIS_REST_TOKEN: limiter.token,
      NODE_OPTIONS: "--max-old-space-size=512 --max-semi-space-size=4",
    },
  },
);
console.log(
  `Local AI preview: http://127.0.0.1:${port} (12 requests per minute). Keep npm run dev:api running.`,
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("error", async () => {
  await limiter.close();
  process.exitCode = 1;
});
child.on("exit", async (code) => {
  await limiter.close();
  process.exitCode = code ?? 0;
});
