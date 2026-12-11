/**
 * What to log about an error, without patient text. AI SDK errors can carry the
 * prompt or the model's output in their fields and even their message
 * ("Type validation failed: Value: {...}"), so only the name and a few safe fields
 * are kept. The message is kept only for plain `Error`s, which our own code throws
 * (e.g. "provider not configured").
 */
export function describeError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { name: "UnknownError" };
  const fields = error as {
    statusCode?: unknown;
    finishReason?: unknown;
    lastError?: unknown;
  };
  return {
    name: error.name,
    ...(error.name === "Error" && { message: error.message.slice(0, 300) }),
    ...(typeof fields.statusCode === "number" && { statusCode: fields.statusCode }),
    ...(typeof fields.finishReason === "string" && { finishReason: fields.finishReason }),
    ...(fields.lastError instanceof Error && { lastError: describeError(fields.lastError) }),
  };
}
