import { fileURLToPath } from "node:url";
import { runnerImport } from "vite-plus";
import type { runScanner } from "./cli";

const local = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

// Node alone cannot load the runtime's sources: they omit file extensions.
const { module } = await runnerImport<{ readonly runScanner: typeof runScanner }>(
  local("./cli.ts"),
  {
    configFile: false,
    root: local("../.."),
  },
);
const [, , ...args] = process.argv;
process.exitCode = await module.runScanner(args);
