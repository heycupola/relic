import { hostname } from "node:os";
import type { DeviceLinkBackend, RecoveryBackend } from "@repo/auth";
import { api, type Id } from "@repo/backend";
import { getApi } from "./api";
import { parseConvexError } from "./cli";
import { type Failure, sharedFailure, toFailure } from "./failure";
import type { JsonErrorCode } from "./json";
import { recoveryBackend } from "./recovery";

export class UnlockCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
    this.name = "UnlockCommandError";
  }
}

/** The person said no, or stopped the command. */
export class UnlockCancelledError extends UnlockCommandError {
  constructor(message = "Cancelled. This device is still locked.") {
    super(message);
    this.name = "UnlockCancelledError";
  }
}

export type UnlockBackend = DeviceLinkBackend &
  Pick<RecoveryBackend, "listCopies"> & { deny(id: string): Promise<unknown> };

const toLinkId = (id: string) => id as Id<"deviceLink">;

export function createUnlockBackend(): UnlockBackend {
  const relic = getApi();
  return {
    getAccount: recoveryBackend.getAccount,
    listCopies: recoveryBackend.listCopies,
    request: (args) => relic.withClient((client) => client.mutation(api.deviceLink.request, args)),
    get: (id) =>
      relic.withClient((client) => client.query(api.deviceLink.get, { id: toLinkId(id) })),
    listPending: () => relic.withClient((client) => client.query(api.deviceLink.listPending, {})),
    approve: ({ id, sealedPrivateKey }) =>
      relic.withClient((client) =>
        client.mutation(api.deviceLink.approve, { id: toLinkId(id), sealedPrivateKey }),
      ),
    deny: (id) =>
      relic.withClient((client) => client.mutation(api.deviceLink.deny, { id: toLinkId(id) })),
    finish: (id) =>
      relic.withClient((client) => client.mutation(api.deviceLink.finish, { id: toLinkId(id) })),
  };
}

/** What the other device shows for this one. */
export function deviceName(host = hostname()): string {
  const name = host.replace(/\.(local|lan|home|localdomain)$/i, "");
  return name ? `${name} (CLI)` : "Relic CLI";
}

/** Whether to ask the server again: it was out of reach, or it asked for a pause. */
export function isTemporaryFailure(err: unknown): boolean {
  const { code } = sharedFailure(err) ?? toFailure(err);
  return code === "network" || code === "rate_limited";
}

/** The answer to a request can come too late, or a second time. */
export function toDeviceFailure(err: unknown): Failure {
  const { code } = parseConvexError(err);
  if (code === "REQUEST_NOT_FOUND") {
    return {
      code: "device_request_expired",
      message: "This request expired. Start again on the device that waits.",
    };
  }
  if (code === "INVALID_OPERATION") {
    return { code: "request_closed", message: "This request was already answered." };
  }
  return toFailure(err);
}
