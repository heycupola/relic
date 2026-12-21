import type { FunctionReference } from "convex/server";
import { components } from "../_generated/api";

export type BetterAuthWhere = {
  field: string;
  operator?:
    | "lt"
    | "lte"
    | "gt"
    | "gte"
    | "eq"
    | "in"
    | "not_in"
    | "ne"
    | "contains"
    | "starts_with"
    | "ends_with";
  value: string | number | boolean | string[] | number[] | null;
  connector?: "AND" | "OR";
  mode?: "sensitive" | "insensitive";
};

type PaginationOpts = { numItems: number; cursor: string | null };

type Paginated<T> = {
  page: T[];
  isDone: boolean;
  continueCursor: string;
};

type AdapterApi = {
  create: FunctionReference<
    "mutation",
    "internal",
    { input: { model: string; data: Record<string, unknown> }; select?: string[] },
    Record<string, unknown>
  >;
  findOne: FunctionReference<
    "query",
    "internal",
    { model: string; where?: BetterAuthWhere[]; select?: string[] },
    Record<string, unknown> | null
  >;
  findMany: FunctionReference<
    "query",
    "internal",
    {
      model: string;
      where?: BetterAuthWhere[];
      limit?: number;
      sortBy?: { field: string; direction: "asc" | "desc" };
      paginationOpts: PaginationOpts;
    },
    Paginated<Record<string, unknown>>
  >;
  updateOne: FunctionReference<
    "mutation",
    "internal",
    { input: { model: string; where?: BetterAuthWhere[]; update: Record<string, unknown> } },
    Record<string, unknown>
  >;
  deleteOne: FunctionReference<
    "mutation",
    "internal",
    { input: { model: string; where?: BetterAuthWhere[] } },
    Record<string, unknown> | null
  >;
  deleteMany: FunctionReference<
    "mutation",
    "internal",
    { input: { model: string; where?: BetterAuthWhere[] }; paginationOpts: PaginationOpts },
    { isDone: boolean; continueCursor: string; count: number }
  >;
};

/**
 * The generated component API predates the SSO/SCIM tables added to the Better Auth
 * schema. The runtime validators come from `betterAuth/generatedSchema.ts`; this
 * wrapper keeps those table names type-safe until Convex codegen is rerun.
 */
export const betterAuthAdapter = components.betterAuth.adapter as unknown as AdapterApi;
