import * as Layer from "effect/Layer";
import type * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";

const EXACT_ROUTER_CONFIG = {
  caseSensitive: true,
  ignoreDuplicateSlashes: false,
  ignoreTrailingSlash: false,
} as const;

/** Pass only the routing target to Effect. Owners retain the admitted request. */
export function routingRequest(request: Request): Request {
  const url = new URL(request.url);
  url.search = "";
  // Effect rejects malformed escapes and treats ';' as the query separator.
  // Escape only the router input. Owners receive the authenticated request.
  url.pathname = url.pathname.replaceAll("%", "%25").replaceAll(";", "%3B");
  return new Request(url, { method: request.method, signal: request.signal });
}

export function apiRouter<
  Id extends string,
  Groups extends HttpApiGroup.Constraint,
  R extends HttpRouter.Request<"Requires", unknown> | HttpRouter.HttpRouter,
>(
  api: HttpApi.HttpApi<Id, Groups>,
  handlers: Layer.Layer<HttpApiGroup.ToService<Id, Groups>, never, R>,
  maxParamLength?: number,
) {
  const routes = HttpApiBuilder.layer(api).pipe(
    Layer.provide(handlers),
    Layer.provide(HttpServer.layerServices),
  );
  const routerConfig =
    maxParamLength === undefined ? EXACT_ROUTER_CONFIG : { ...EXACT_ROUTER_CONFIG, maxParamLength };
  return HttpRouter.toWebHandler(routes, { disableLogger: true, routerConfig });
}
