import { defineTable } from "convex/server";
import { type Infer, v } from "convex/values";

export const consumerKindValidator = v.union(
  /** A repository on a device. */
  v.literal("repository"),
  v.literal("ci"),
  /** A service token outside CI, such as a server. */
  v.literal("service"),
  v.literal("kubernetes"),
  v.literal("terraform"),
  v.literal("agent"),
  v.literal("preview"),
  /** An API key outside CI. */
  v.literal("api_key"),
  /** A deploy platform that `relic push` copied the keys to. */
  v.literal("platform"),
  /** A person with a temporary access grant. */
  v.literal("grant"),
  /** A client from before usage recording: only the account is known. */
  v.literal("unidentified"),
);
export type ConsumerKind = Infer<typeof consumerKindValidator>;

export const consumerStateValidator = v.union(
  v.literal("active"),
  v.literal("quiet"),
  v.literal("retired"),
);
export type ConsumerState = Infer<typeof consumerStateValidator>;

/**
 * What a client says about itself when it reads keys. Every field is optional and `kind` is a plain
 * string, because a client that is newer than the server must still get its keys.
 */
export const consumerInputValidator = v.object({
  kind: v.optional(v.string()),
  /** `owner/name` of the repository, or the name of its folder. Never a path. */
  repository: v.optional(v.string()),
  device: v.optional(v.string()),
  /** A random ID of the installation, so that two devices with one name stay apart. */
  deviceId: v.optional(v.string()),
  /** The command gets only the keys of this scope, although the client fetched all of them. */
  scope: v.optional(v.string()),
});
export type ConsumerInput = Infer<typeof consumerInputValidator>;

/** Who reads keys, and which key names on which day. Never values, arguments, paths or output. */
export const usageTables = {
  consumer: defineTable({
    projectId: v.id("project"),
    /** Tells the consumers of a project apart. Built by the server; see `lib/usage.ts`. */
    identity: v.string(),
    kind: consumerKindValidator,
    name: v.optional(v.string()),
    device: v.optional(v.string()),
    userId: v.optional(v.string()),
    /** Every service account this consumer signed in with. */
    serviceAccountIds: v.array(v.id("serviceAccount")),
    firstSeenAt: v.number(),
    /** Written once a day, and again when a use follows a confirmed state. */
    lastSeenAt: v.number(),
    /** A person's word. Without it the state is a suggestion. */
    confirmedState: v.optional(consumerStateValidator),
    confirmedAt: v.optional(v.number()),
    confirmedBy: v.optional(v.string()),
  })
    .index("by_project", ["projectId"])
    .index("by_project_identity", ["projectId", "identity"])
    .index("by_user", ["userId"])
    .index("by_lastSeenAt", ["lastSeenAt"]),
  /** The latest use of each key by a consumer in one environment. */
  consumerKeys: defineTable({
    consumerId: v.id("consumer"),
    projectId: v.id("project"),
    environmentId: v.id("environment"),
    keys: v.array(
      v.object({ secretId: v.id("secret"), firstDay: v.number(), lastDay: v.number() }),
    ),
  })
    .index("by_project", ["projectId"])
    .index("by_environment", ["environmentId"])
    .index("by_consumer_environment", ["consumerId", "environmentId"]),
  /** The key names a consumer was given on one day. `day` counts UTC days since 1970. */
  consumerDay: defineTable({
    consumerId: v.id("consumer"),
    projectId: v.id("project"),
    environmentId: v.id("environment"),
    day: v.number(),
    keys: v.array(v.string()),
  })
    .index("by_project", ["projectId"])
    .index("by_day", ["day"])
    .index("by_consumer_day", ["consumerId", "day", "environmentId"]),
  /** Whether an account or an organization records usage. Without a row it does. */
  usageSetting: defineTable({
    /** An organization ID, a user ID, or `*` for when this server began to record. */
    owner: v.string(),
    enabled: v.boolean(),
    /** When recording was last turned on. Nothing is known about the time before. */
    enabledAt: v.number(),
    updatedBy: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_owner", ["owner"]),
};
