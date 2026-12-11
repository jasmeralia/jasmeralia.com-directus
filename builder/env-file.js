/* global module, process, require */

const { readFileSync } = require("node:fs");

const ASSIGNMENT = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=.*$/;

function validateEnvFile(contents, filePath) {
  for (const [index, line] of contents.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (!ASSIGNMENT.test(line)) {
      throw new Error(`Malformed builder environment file at line ${index + 1}: ${filePath}`);
    }
  }
}

function loadBuilderEnv(env = process.env) {
  const filePath = env.BUILDER_ENV_FILE;
  if (!filePath) return false;

  let contents;
  try {
    contents = readFileSync(filePath, "utf8");
  } catch (error) {
    throw new Error(`Unable to read configured builder environment file: ${filePath}`, {
      cause: error,
    });
  }
  validateEnvFile(contents, filePath);

  if (typeof process.loadEnvFile !== "function") {
    throw new Error("This Node.js runtime does not support process.loadEnvFile().");
  }
  process.loadEnvFile(filePath);
  return true;
}

module.exports = { loadBuilderEnv, validateEnvFile };
