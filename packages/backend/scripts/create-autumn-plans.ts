/**
 * Creates the plans of the new pricing in Autumn. A deployment does the same for its own account,
 * so this is for trying them in the sandbox.
 *
 *     AUTUMN_SECRET_KEY=... bun scripts/create-autumn-plans.ts            # shows what is missing
 *     AUTUMN_SECRET_KEY=... bun scripts/create-autumn-plans.ts --apply    # sandbox
 *     AUTUMN_SECRET_KEY=... bun scripts/create-autumn-plans.ts --apply --live
 */
import { Autumn } from "autumn-js";
import { setUpPlans } from "../convex/lib/autumnPlans";

const secretKey = process.env.AUTUMN_SECRET_KEY;
if (!secretKey) throw new Error("Set AUTUMN_SECRET_KEY");

const result = await setUpPlans(new Autumn({ secretKey }), {
  apply: process.argv.includes("--apply"),
  allowLive: process.argv.includes("--live"),
});
console.log(JSON.stringify(result, null, 2));
if (result.plans.some((plan) => plan.mismatches.length > 0)) process.exitCode = 1;
