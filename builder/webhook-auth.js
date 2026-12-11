/* global Buffer, module, require */

const { timingSafeEqual } = require("node:crypto");

const MIN_SECRET_LENGTH = 16;

function validateWebhookSecrets(current, previous = "") {
  if (typeof current !== "string" || current.length < MIN_SECRET_LENGTH) {
    throw new Error(`WEBHOOK_SECRET must contain at least ${MIN_SECRET_LENGTH} characters.`);
  }
  if (
    previous !== ""
    && (typeof previous !== "string" || previous.length < MIN_SECRET_LENGTH)
  ) {
    throw new Error(
      `WEBHOOK_SECRET_PREVIOUS must be empty or contain at least ${MIN_SECRET_LENGTH} characters.`,
    );
  }
}

function matchesSecret(candidate, expected) {
  if (typeof candidate !== "string" || !expected) return false;
  const candidateBuffer = Buffer.from(candidate, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (candidateBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(candidateBuffer, expectedBuffer);
}

function matchWebhookSecret(candidate, current, previous = "") {
  if (matchesSecret(candidate, current)) return "current";
  if (previous && matchesSecret(candidate, previous)) return "previous";
  return null;
}

module.exports = { matchWebhookSecret, validateWebhookSecrets };
