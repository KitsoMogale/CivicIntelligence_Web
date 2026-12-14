import { spawn } from "node:child_process";
const port = process.env.VERIFY_PORT ?? "3100";
const child = spawn(
  process.execPath,
  ["scripts/start-local.mjs", "--port", port, "--dir", ".next-verify"],
  {
    stdio: "inherit",
    windowsHide: true,
    env: {
      ...process.env,
      KNOWLEDGE_API_URL: process.env.KNOWLEDGE_API_URL ?? "",
    },
  },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
