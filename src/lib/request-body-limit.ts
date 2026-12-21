export class RequestBodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super("The request body exceeds the " + maxBytes + " byte upload limit.");
    this.name = "RequestBodyTooLargeError";
  }
}

/**
 * Parse multipart form data through a byte-counting stream. Content-Length is
 * not trusted: chunked requests are capped as bytes arrive, before formData()
 * can buffer an unbounded body.
 */
export async function parseFormDataWithLimit(request: Request, maxBytes: number): Promise<FormData> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error("A positive request body limit is required.");
  }
  if (!request.body) throw new Error("The upload request has no body.");

  let totalBytes = 0;
  const limitedBody = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        controller.error(new RequestBodyTooLargeError(maxBytes));
        return;
      }
      controller.enqueue(chunk);
    },
  }));

  try {
    return await new Response(limitedBody, { headers: request.headers }).formData();
  } catch (error) {
    if (totalBytes > maxBytes) throw new RequestBodyTooLargeError(maxBytes);
    throw error;
  }
}
