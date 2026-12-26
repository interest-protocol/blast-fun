import { TRANSPORT_LIMITS } from "./contracts.ts";
import { refusal } from "./responses.ts";

/** One permit covers authentication, handler work and the entire streamed response. */
export function requestLifetime(
  request: Request,
  release: () => void,
  code: string,
  deadlineMs: number = TRANSPORT_LIMITS.deadlineMs,
) {
  const controller = new AbortController();
  let released = false;
  let completeBody: (() => void) | undefined;
  const aborted = Promise.withResolvers<Response>();

  function finish() {
    if (released) {
      return;
    }
    released = true;
    clearTimeout(timer);
    request.signal.removeEventListener("abort", disconnected);
    release();
  }

  function abort(reason: unknown) {
    if (controller.signal.aborted) {
      return;
    }
    controller.abort(reason);
    aborted.resolve(refusal(503, code, 5));
    completeBody?.();
  }

  const disconnected = () => abort(request.signal.reason);
  const timer = setTimeout(
    () => abort(new Error("Backend request deadline exceeded.")),
    deadlineMs,
  );
  request.signal.addEventListener("abort", disconnected, { once: true });
  if (request.signal.aborted) {
    disconnected();
  }

  function responseBody(response: Response): Response {
    if (controller.signal.aborted || !response.body || request.method === "HEAD") {
      void Promise.resolve(response.body?.cancel())
        .catch(() => {})
        .then(finish);
      return controller.signal.aborted
        ? refusal(503, code, 5)
        : new Response(null, {
            status: response.status,
            headers: response.headers,
          });
    }
    const reader = response.body.getReader();
    let streamController: ReadableStreamDefaultController<Uint8Array>;
    let ended = false;

    function end(reason?: unknown) {
      if (ended) {
        return;
      }
      ended = true;
      if (reason) {
        streamController.error(reason);
        void reader
          .cancel(reason)
          .catch(() => {})
          .then(finish);
      } else {
        finish();
      }
    }

    completeBody = () => end(controller.signal.reason);
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        streamController = stream;
      },
      async pull(stream) {
        try {
          const chunk = await reader.read();
          if (ended) {
            return;
          }
          if (chunk.done) {
            stream.close();
            end();
          } else {
            stream.enqueue(chunk.value);
          }
        } catch (error) {
          end(error);
        }
      },
      cancel(reason) {
        if (!ended) {
          ended = true;
          controller.abort(reason);
        }
        return reader
          .cancel(reason)
          .catch(() => {})
          .then(finish);
      },
    });
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }

  return {
    signal: controller.signal,
    run(operation: Promise<Response>) {
      const response = operation
        .catch((error: unknown) => (error instanceof Response ? error : refusal(503, code, 5)))
        .then(responseBody)
        .catch(() => responseBody(refusal(503, code, 5)));
      return Promise.race([response, aborted.promise]);
    },
  };
}
