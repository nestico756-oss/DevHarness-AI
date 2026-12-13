import assert from "node:assert/strict";
import { test } from "node:test";
import { ModelRouter } from "../ai/modelRouter.js";
import { OpenCodeAdapter } from "../ai/openCodeAdapter.js";
import { ProviderUnavailableError } from "../ai/provider.js";

test("router does not claim OpenCode is available or execute requests", async () => {
  const router = new ModelRouter([new OpenCodeAdapter()]);

  await assert.rejects(
    router.generate("opencode", { prompt: "status", model: "default" }),
    ProviderUnavailableError,
  );
});

test("router rejects unknown providers", async () => {
  const router = new ModelRouter([]);

  await assert.rejects(
    router.generate("unknown", { prompt: "hello", model: "default" }),
    ProviderUnavailableError,
  );
});
