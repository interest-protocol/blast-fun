import { ingressAddress } from "@blast/core/lib/web-security/ingress.ts";
import {
  type createAfterResponseScheduler,
  createRequestWork,
  runWithRequestWork,
} from "@blast/server/lib/request-work.ts";
import { cronRequest } from "./cron.ts";
import { privateRequest } from "./private.ts";

import type { TransportAdmission } from "./admission.ts";
import type { BackendHttpOptions, TransportContext } from "./contracts.ts";
import { requestLifetime } from "./lifetime.ts";
import type { RequestTarget } from "./request.ts";
import { authenticate } from "./request.ts";
import { refusal, unavailableCode } from "./responses.ts";

type BackgroundWork = ReturnType<typeof createAfterResponseScheduler>;

export async function executePartnerRequest(
  request: Request,
  transportContext: TransportContext,
  options: BackendHttpOptions,
  admission: TransportAdmission,
  preparePartner: NonNullable<BackendHttpOptions["preparePartner"]>,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const release = admission.reservePartner();
  let releaseLane: (() => void) | undefined;
  const lifetime = requestLifetime(
    request,
    () => {
      releaseLane?.();
      release();
    },
    unavailableCode(path),
  );
  return lifetime.run(invokePartner());

  async function invokePartner(): Promise<Response> {
    const transport = await authenticate(
      request,
      transportContext.peerAddress,
      options,
      lifetime.signal,
      false,
    );
    if (transport instanceof Response) {
      return transport;
    }
    const prepared = await preparePartner(transport.request, transport.client, transport.gateway);
    if (!prepared) {
      return options.handle(
        transport.request,
        transport.client,
        transport.gatewayAuthenticated,
        transport.gateway,
      );
    }
    if (prepared.response) {
      return prepared.response;
    }
    releaseLane = prepared.release;
    lifetime.signal.throwIfAborted();
    return prepared.handle();
  }
}

export async function executeOrdinaryRequest(
  request: Request,
  target: RequestTarget,
  transportContext: TransportContext,
  options: BackendHttpOptions,
  admission: TransportAdmission,
  background: BackgroundWork,
): Promise<Response> {
  const operator = target.kind === "operator" ? target.operator : undefined;
  const permit = admission.reserveOrdinary(target, transportContext.pendingRequests);
  let releasePrivateLane: (() => void) | undefined;
  let work: ReturnType<typeof createRequestWork> | undefined;
  const lifetime = requestLifetime(
    request,
    () => {
      const release = () => {
        releasePrivateLane?.();
        permit();
      };
      if (work) {
        void work.complete().then(release);
      } else {
        release();
      }
    },
    unavailableCode(target.path),
    target.budget,
  );

  const operatorSignal = operator?.operationDeadlineMs
    ? AbortSignal.any([lifetime.signal, AbortSignal.timeout(operator.operationDeadlineMs)])
    : lifetime.signal;
  return lifetime.run(invokeOwner());

  function runWork(handle: () => Promise<Response>, signal: AbortSignal) {
    work = createRequestWork(background);
    return runWithRequestWork(work, handle, signal);
  }

  async function invokeOwner(): Promise<Response> {
    if (target.kind === "cron") {
      transportContext.authenticatedWork?.(target.contract);
      return runWork(
        () => cronRequest(request, target.contract, target.api, lifetime.signal),
        lifetime.signal,
      );
    }
    if (target.kind === "private") {
      if (
        !ingressAddress(
          request,
          transportContext.peerAddress,
          options.ingress ?? { mode: "direct" },
        )
      ) {
        return refusal(403, "private_gateway_forbidden");
      }
      return runWork(
        () =>
          privateRequest(
            request,
            target.contract,
            {
              ...options,
              redis: options.privateReplayRedis ?? options.redis,
              privateApi: target.api,
              onAuthenticated(proof) {
                releasePrivateLane = admission.reservePrivate(proof.route);
                transportContext.authenticatedWork?.({
                  workBudgetMs: target.budget,
                });
              },
            },
            lifetime.signal,
          ),
        lifetime.signal,
      );
    }
    const transport = await authenticate(
      request,
      transportContext.peerAddress,
      options,
      lifetime.signal,
      !!operator,
    );
    if (transport instanceof Response) {
      return transport;
    }
    if (target.kind === "analytics") {
      return target.api.handle(transport.request);
    }
    if (operator?.workBudgetMs) {
      transportContext.authenticatedWork?.({ workBudgetMs: operator.workBudgetMs });
    }
    const handle = () =>
      options.handle(
        transport.request,
        transport.client,
        transport.gatewayAuthenticated,
        transport.gateway,
      );
    return operator ? runWork(handle, operatorSignal) : handle();
  }
}
