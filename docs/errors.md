# Errors

A failed action says what happened and what the user can do next. It keeps its error code and
request reference where support can find them.

On a page the reader sees only the sentence and its next step. The code and the reference stay
off screen, and a toast leaves them out of the spoken text too.

## Backend convention

- Answer with a stable public `error.code`, a fixed safe `error.message` and the right status.
  Never return an exception's own message.
- The request reference travels in the `X-Request-ID` header, not in the body. Presale and
  social schemas are closed, and clients reject a body with an undeclared field.
- Generate the reference on the server. Never trust one that a caller sends.
- Give every error that can be thrown while a server or worker runs a stable name: a class, a
  tag (`Schema.TaggedError` in Effect code) or a `code`. A bare `Error` shows in logs only as
  `"Error"`, which nobody can trace. When a library throws one, name it where it enters our
  code, as `nameDriverError` does. Startup checks and can't-happen guards may stay plain.
- Messages never carry hostnames, credentials, keys or user data. Never log request headers,
  request bodies or arbitrary exception messages.

## After money may have moved

Never replay a payment, trade or claim on its own after an unclear failure: the first one may
have landed. Keep the transaction digest, show it, and offer to check it. Never say that
nothing was sent unless the chain proves it.
