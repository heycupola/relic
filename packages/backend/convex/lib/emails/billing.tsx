import { EmailKind } from "../types";
import { count, formatDate, plainText } from "./format";
import { Action, Code, Paragraph, Rows } from "./layout";
import { links, type Templates } from "./template";

type PlanOwner = { organizationId?: string; organizationName?: string };

/** The same emails cover a person's Pro plan and an organization's Team plan. */
function describePlan({ organizationId, organizationName }: PlanOwner) {
  if (organizationId === undefined) {
    return { name: "Pro", of: "Your Pro", manage: links.dashboard(), renew: links.upgrade() };
  }
  const organization = links.organization(organizationId);
  return {
    name: "Team",
    of: `The Team ${organizationName ? `plan of ${plainText(organizationName)}` : "plan"}`,
    manage: organization,
    renew: organization,
  };
}

function whatEnds(owner: PlanOwner, readOnly: boolean): string {
  if (owner.organizationId !== undefined) {
    return "the organization's projects are read-only. Members can still see and export secrets, but nobody can change them";
  }
  return readOnly
    ? "your account is read-only and collaborators lose access. You can still see and export your secrets"
    : "you keep only your newest project, and your collaborators lose access";
}

export const billingTemplates: Templates<
  | EmailKind.AccessRestricted
  | EmailKind.FreePlanEnding
  | EmailKind.GracePeriodEnding
  | EmailKind.GracePeriodStarted
  | EmailKind.PlanUpgraded
  | EmailKind.TeamStarted
  | EmailKind.TrialEnded
  | EmailKind.TrialEnding
> = {
  [EmailKind.PlanUpgraded]: (data) => ({
    subject: data.trialEndsAt ? "Your Pro trial has started" : "Your Pro plan is active",
    preview: data.trialEndsAt
      ? `The trial ends on ${formatDate(data.trialEndsAt)}.`
      : "See what it includes.",
    body: (
      <>
        {data.trialEndsAt !== undefined && (
          <Paragraph>
            It ends on {formatDate(data.trialEndsAt)}. Your card is charged then, unless you cancel
            before.
          </Paragraph>
        )}
        <Rows
          rows={[
            { label: "Projects", value: "5 included" },
            {
              label: "Sharing",
              value: `${count(data.sharesPerProject ?? 5, "collaborator")} per project`,
            },
            { label: "Automation", value: "API keys, service accounts and OIDC" },
            { label: "Protection", value: "Approval for production environments" },
          ]}
        />
        <Action href={links.dashboard()}>Open dashboard</Action>
      </>
    ),
  }),

  [EmailKind.TeamStarted]: (data) => ({
    subject: data.trialEndsAt
      ? `The Team trial of ${plainText(data.organizationName)} has started`
      : `${plainText(data.organizationName)} is on the Team plan`,
    preview: `${count(data.people, "person", "people")}, $${data.monthlyPriceUsd} a month`,
    body: (
      <>
        <Paragraph>
          Projects can now belong to the organization, so they stay when someone leaves.
        </Paragraph>
        <Rows
          rows={[
            { label: "People", value: data.people },
            { label: "Price", value: `$${data.monthlyPriceUsd} a month` },
            data.trialEndsAt !== undefined && {
              label: "First charge",
              value: `${formatDate(data.trialEndsAt)}, unless you cancel before`,
            },
          ]}
        />
        <Action href={links.organization(data.organizationId)}>Open organization</Action>
      </>
    ),
  }),

  [EmailKind.TrialEnding]: (data) => {
    const plan = describePlan(data);
    const date = formatDate(data.endsAt);
    return {
      subject: `Your ${plan.name} trial ends on ${date}`,
      preview: `Your card is charged $${data.priceUsd} then.`,
      body: (
        <>
          <Paragraph>To keep the plan, you don&apos;t have to do anything.</Paragraph>
          <Rows
            rows={[
              !!data.organizationName && {
                label: "Organization",
                value: plainText(data.organizationName),
              },
              { label: "First charge", value: date, tone: "amber" },
              { label: "Price", value: `$${data.priceUsd} a ${data.interval}` },
            ]}
          />
          <Paragraph>To avoid the charge, cancel in the billing portal before that date.</Paragraph>
          <Action href={plan.manage}>Manage plan</Action>
        </>
      ),
    };
  },

  [EmailKind.TrialEnded]: (data) => {
    const plan = describePlan(data);
    return {
      subject: `Your ${plan.name} trial has ended`,
      preview: data.paymentFailed
        ? "We couldn't charge your card."
        : "Your secrets are still there, and you can export them.",
      body: (
        <>
          <Paragraph>
            {data.paymentFailed && "We couldn't charge your card. "}
            {data.organizationId === undefined
              ? "Your account is read-only now. You can still see and export your secrets."
              : `The projects of ${plainText(data.organizationName ?? "the organization")} are read-only now. Members can still see and export secrets.`}
          </Paragraph>
          <Action href={data.paymentFailed ? plan.manage : plan.renew}>
            {data.paymentFailed ? "Update card" : `Start ${plan.name}`}
          </Action>
        </>
      ),
    };
  },

  [EmailKind.GracePeriodStarted]: (data) => {
    const plan = describePlan(data);
    const days = count(data.daysRemaining, "day");
    return {
      subject: data.paymentFailed
        ? `Your payment for Relic ${plan.name} failed`
        : `${plan.of}${data.organizationId === undefined ? " plan" : ""} has ended`,
      preview: `Everything keeps working for ${days}.`,
      body: (
        <>
          <Paragraph>
            Everything keeps working for {days}. After that, {whatEnds(data, !!data.readOnlyAfter)}.
          </Paragraph>
          <Action href={data.paymentFailed ? plan.manage : plan.renew}>
            {data.paymentFailed ? "Update card" : `Renew ${plan.name}`}
          </Action>
        </>
      ),
    };
  },

  [EmailKind.GracePeriodEnding]: (data) => {
    const plan = describePlan(data);
    const date = formatDate(data.endsAt);
    return {
      subject:
        data.organizationId !== undefined
          ? `${plainText(data.organizationName ?? "Your organization")} becomes read-only on ${date}`
          : data.readOnlyAfter
            ? `Your account becomes read-only on ${date}`
            : `Your projects are restricted from ${date}`,
      preview: `Renew ${plan.name} to keep everything as it is.`,
      body: (
        <>
          <Paragraph>
            {plan.of}
            {data.organizationId === undefined && " plan"} has ended. From {date},{" "}
            {whatEnds(data, data.readOnlyAfter)}.
          </Paragraph>
          <Action href={plan.renew}>Renew {plan.name}</Action>
        </>
      ),
    };
  },

  [EmailKind.AccessRestricted]: (data) => ({
    subject: data.readOnly ? "Your account is read-only now" : "Your projects are restricted now",
    preview: data.readOnly
      ? "You can still see and export your secrets."
      : "Renew Pro, or archive projects to fit the Free plan.",
    body: (
      <>
        <Paragraph>
          {data.readOnly
            ? "Your Pro plan ended 7 days ago. You can still see and export your secrets, but you can't change them."
            : "Your Pro plan ended 7 days ago. Renew it, or archive projects until you are within the Free plan."}
        </Paragraph>
        {data.ownedProjectCount + data.sharedProjectCount > 0 && (
          <Rows
            rows={[
              data.ownedProjectCount > 0 && {
                label: data.readOnly ? "Read-only" : "Locked",
                value: count(data.ownedProjectCount, "project"),
              },
              data.sharedProjectCount > 0 && {
                label: "Not shared",
                value: `${count(data.sharedProjectCount, "project")}, collaborators lost access`,
              },
            ]}
          />
        )}
        <Action href={links.upgrade()}>Renew Pro</Action>
      </>
    ),
  }),

  [EmailKind.FreePlanEnding]: (data) => ({
    subject: `The Relic Free plan ends on ${formatDate(data.endsAt)}`,
    preview: "Nothing changes until then.",
    body: (
      <>
        <Paragraph>
          Relic is a small, self-funded product, and we can no longer offer a Free plan. Nothing
          changes until {formatDate(data.endsAt)}. After that your account is read-only: you can see
          and export your secrets, but not change them.
        </Paragraph>
        <Rows
          rows={[
            {
              label: "Move to Pro",
              value: `$${data.priceUsd} a month or $${data.yearlyPriceUsd} a year. If you never had Pro, the first ${data.trialDays} days are free. The trial needs a card and becomes a paid plan unless you cancel.`,
            },
            {
              label: "Leave",
              value: (
                <>
                  Export your secrets with <Code>relic export</Code>.
                </>
              ),
            },
            {
              label: "Do nothing",
              value: "We don't charge you, and we keep your encrypted data.",
            },
          ]}
        />
        <Paragraph>Projects that other people share with you stay free.</Paragraph>
        <Action href={links.upgrade()}>See Pro</Action>
      </>
    ),
  }),
};
