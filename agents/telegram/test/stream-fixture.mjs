export function provider(
  request,
  {
    first = "Slippage is a price difference.",
    second = " Preview quotes can change.",
    id = "gen-1",
    cost = 0.00006,
    total = 400,
    output = 32,
    barrier,
    incomplete = false,
    receiptChoices = [],
    finish = "stop",
  } = {},
) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      function chunk(value) {
        const data =
          typeof value === "string"
            ? value
            : JSON.stringify({ model: request.model, id, ...value });
        const bytes = encoder.encode("data: " + data + "\r\n\r\n");
        controller.enqueue(bytes.slice(0, 7));
        controller.enqueue(bytes.slice(7));
      }
      controller.enqueue(encoder.encode(": OPENROUTER PROCESSING\n\n"));
      chunk({ choices: [{ index: 0, delta: { content: first }, finish_reason: null }] });
      if (barrier) await barrier;
      chunk({ choices: [{ index: 0, delta: { content: second }, finish_reason: finish }] });
      if (!incomplete) {
        chunk({
          choices: receiptChoices,
          usage: { total_tokens: total, completion_tokens: output, cost },
        });
        chunk("[DONE]");
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream" } });
}
