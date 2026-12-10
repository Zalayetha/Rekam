/**
 * An error's name and message, safe to log. AI SDK errors also carry the request
 * body and model output, which hold patient text, so never log the error itself.
 */
export function describeError(error: unknown) {
  return error instanceof Error
    ? { name: error.name, message: error.message.slice(0, 300) }
    : { name: "UnknownError", message: String(error).slice(0, 300) };
}
