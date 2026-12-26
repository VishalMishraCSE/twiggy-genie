import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "twiggy-genie-api",
    entrypoint,
    compatibilityDate: "2026-12-26",
    compatibilityFlags: ["nodejs_compat"],
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true, headSamplingRate: 0.05 },
      issues: { enabled: true },
    },
    env: {
      DB: bindings.d1({
        id: "f0bec007-a868-4fcd-a110-09d7fe0371f1",
        name: "twiggy-genie-db",
      }),
      AI: bindings.ai({ dev: { remote: true } }),
      APP_ORIGIN: bindings.text(
        "https://twiggy-genie-web.twiggy-genie-vishal.workers.dev,http://localhost:3000,http://127.0.0.1:3000",
      ),
      SIMULATOR_SPEED_MULTIPLIER: bindings.text("4"),
    },
  },
});
