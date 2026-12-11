import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { loadBuilderEnv } = require("../../builder/env-file.js") as {
  loadBuilderEnv: (env?: NodeJS.ProcessEnv) => boolean;
};
const { matchWebhookSecret, validateWebhookSecrets } = require(
  "../../builder/webhook-auth.js",
) as {
  matchWebhookSecret: (candidate: string, current: string, previous?: string) => string | null;
  validateWebhookSecrets: (current: string, previous?: string) => void;
};

const CURRENT = "current-secret-value-long-enough";
const PREVIOUS = "previous-secret-value-long-enough";
const ENV_KEY = "BUILDER_ENV_FILE_TEST_VALUE";
const originalEnvValue = process.env[ENV_KEY];

function withEnvFile(contents: string, callback: (filePath: string) => void) {
  const directory = mkdtempSync(path.join(tmpdir(), "builder-env-test-"));
  const filePath = path.join(directory, "builder.env");
  writeFileSync(filePath, contents, { mode: 0o600 });
  try {
    callback(filePath);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

afterEach(() => {
  if (originalEnvValue === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = originalEnvValue;
  vi.restoreAllMocks();
});

describe("builder environment file", () => {
  it("does not load a file when BUILDER_ENV_FILE is not configured", () => {
    expect(loadBuilderEnv({})).toBe(false);
  });

  it("fails closed when the configured file is missing", () => {
    expect(() => loadBuilderEnv({ BUILDER_ENV_FILE: "/path/that/does/not/exist" }))
      .toThrow("Unable to read configured builder environment file");
  });

  it("rejects malformed non-comment lines", () => {
    withEnvFile("GOOD=value\nnot an assignment\n", (filePath) => {
      expect(() => loadBuilderEnv({ BUILDER_ENV_FILE: filePath }))
        .toThrow("Malformed builder environment file at line 2");
    });
  });

  it("keeps existing process variables ahead of file values", () => {
    process.env[ENV_KEY] = "from-process";
    withEnvFile(`${ENV_KEY}=from-file\n`, (filePath) => {
      expect(loadBuilderEnv({ BUILDER_ENV_FILE: filePath })).toBe(true);
      expect(process.env[ENV_KEY]).toBe("from-process");
    });
  });

  it("fails closed if the runtime lacks process.loadEnvFile", () => {
    const originalLoader = process.loadEnvFile;
    withEnvFile("GOOD=value\n", (filePath) => {
      process.loadEnvFile = undefined as typeof process.loadEnvFile;
      try {
        expect(() => loadBuilderEnv({ BUILDER_ENV_FILE: filePath }))
          .toThrow("does not support process.loadEnvFile()");
      } finally {
        process.loadEnvFile = originalLoader;
      }
    });
  });
});

describe("builder webhook authentication", () => {
  it("accepts the current secret", () => {
    expect(matchWebhookSecret(CURRENT, CURRENT)).toBe("current");
  });

  it("accepts a configured previous secret", () => {
    expect(matchWebhookSecret(PREVIOUS, CURRENT, PREVIOUS)).toBe("previous");
  });

  it("rejects a wrong secret", () => {
    expect(matchWebhookSecret("wrong-secret-value-long-enough", CURRENT, PREVIOUS)).toBeNull();
  });

  it("rejects length mismatches safely", () => {
    expect(matchWebhookSecret("short", CURRENT, PREVIOUS)).toBeNull();
  });

  it("treats an empty previous secret as disabled", () => {
    expect(matchWebhookSecret(PREVIOUS, CURRENT, "")).toBeNull();
    expect(() => validateWebhookSecrets(CURRENT, "")).not.toThrow();
  });

  it("enforces minimum lengths for the current and configured previous secrets", () => {
    expect(() => validateWebhookSecrets("too-short")).toThrow("WEBHOOK_SECRET must contain");
    expect(() => validateWebhookSecrets(CURRENT, "too-short"))
      .toThrow("WEBHOOK_SECRET_PREVIOUS must be empty or contain");
    expect(() => validateWebhookSecrets(CURRENT, PREVIOUS)).not.toThrow();
  });
});
