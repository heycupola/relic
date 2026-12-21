import { awsRotationAdapterFactory } from "./aws";
import { postgresRotationAdapterFactory } from "./postgres";
import { stripeRotationAdapterFactory } from "./stripe";
import type { RotationAdapterFactory } from "./types";

export const ROTATION_ADAPTER_FACTORIES: RotationAdapterFactory[] = [
  stripeRotationAdapterFactory,
  awsRotationAdapterFactory,
  postgresRotationAdapterFactory,
];

export function findRotationAdapterFactory(provider: string): RotationAdapterFactory | undefined {
  const normalized = provider.trim().toLowerCase();
  return ROTATION_ADAPTER_FACTORIES.find(
    (factory) => factory.id === normalized || factory.aliases.includes(normalized),
  );
}

export function supportedRotationProviders(): string {
  return ROTATION_ADAPTER_FACTORIES.map((factory) => factory.id).join(", ");
}
