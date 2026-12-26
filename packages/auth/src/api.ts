import { api } from "@repo/backend";
import { ConvexHttpClient } from "convex/browser";
import { CONVEX_URL } from "./constants";
import type {
  DeviceCodeRequest,
  DeviceCodeResponse,
  DeviceTokenRequest,
  DeviceTokenResponse,
} from "./types";

export interface PublicApiOptions {
  /** Replaces the global `fetch`, such as with one that has a timeout. */
  fetch?: typeof globalThis.fetch;
}

function createClient(options: PublicApiOptions): ConvexHttpClient {
  return new ConvexHttpClient(CONVEX_URL, options);
}

export class PublicApi {
  private client: ConvexHttpClient;

  constructor(options: PublicApiOptions = {}) {
    this.client = createClient(options);
  }

  async requestDeviceCode(args: DeviceCodeRequest = {}): Promise<DeviceCodeResponse> {
    return this.client.mutation(api.deviceAuth.requestDeviceCode, { ...args });
  }

  async pollDeviceToken(args: DeviceTokenRequest): Promise<DeviceTokenResponse> {
    return this.client.mutation(api.deviceAuth.pollDeviceToken, { ...args });
  }
}

export const publicApi = new PublicApi();
