import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "twiggy-genie-web",
    entrypoint,
    compatibilityDate: "2026-12-26",
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true, headSamplingRate: 0.05 },
      issues: { enabled: true },
    },
    env: {
      ASSETS: bindings.assets(),
      API: bindings.worker({ worker: "twiggy-genie-api" }),
    },
  },
});
