import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Expiry is enforced at read time; these jobs only remove obsolete records and ciphertext.
crons.interval("cleanup-expired-previews", { minutes: 15 }, internal.preview._cleanupExpired, {});
crons.interval(
  "purge-expired-device-links",
  { minutes: 15 },
  internal.deviceLink._purgeExpired,
  {},
);
crons.interval(
  "purge-expired-grants",
  { hours: 1 },
  internal.accessRequest._purgeExpiredGrants,
  {},
);

crons.daily(
  "reconcile-plans-with-autumn",
  { hourUTC: 2, minuteUTC: 0 },
  internal.billing._reconcilePlans,
  {},
);

crons.daily(
  "reconcile-teams-with-autumn",
  { hourUTC: 2, minuteUTC: 30 },
  internal.organizationBilling._reconcileTeams,
  {},
);

crons.daily(
  "batch-send-access-restricted-emails",
  { hourUTC: 3, minuteUTC: 0 },
  internal.user._queueAccessRestrictedEmails,
  {},
);

// After the plan reconciles above, and in the working day of Europe and the US east coast.
crons.daily("send-reminders", { hourUTC: 13, minuteUTC: 0 }, internal.reminders._sendAll, {});

crons.daily(
  "cleanup-old-webhook-events",
  { hourUTC: 4, minuteUTC: 0 },
  internal.webhook._cleanupOldEvents,
  {},
);

crons.daily("purge-old-usage", { hourUTC: 4, minuteUTC: 30 }, internal.usage._purge, {});

crons.weekly(
  "send-rotation-digest",
  { dayOfWeek: "monday", hourUTC: 9, minuteUTC: 0 },
  internal.rotation._sendWeeklyRotationDigests,
  {},
);

export default crons;
