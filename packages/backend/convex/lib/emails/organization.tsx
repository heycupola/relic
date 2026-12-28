import { EmailKind } from "../types";
import { count, formatDate, plainText, unlinked } from "./format";
import { Action, Code, Commands, Paragraph, Rows, Strong, TextLink } from "./layout";
import { links, type Templates } from "./template";

const MAX_LISTED_PROJECTS = 25;

export const organizationTemplates: Templates<
  | EmailKind.AuditWebhookFailing
  | EmailKind.CredentialsExpiring
  | EmailKind.InvitationAccepted
  | EmailKind.KeyRotationNeeded
  | EmailKind.OrganizationInvitation
  | EmailKind.RotationDigest
> = {
  [EmailKind.OrganizationInvitation]: (data) => ({
    subject: `Invitation to ${plainText(data.organizationName)} on Relic`,
    preview: `From ${plainText(data.inviterName)}. It expires in 7 days.`,
    body: (
      <>
        <Paragraph>
          <Strong>{unlinked(data.inviterName)}</Strong> invited you to join{" "}
          <Strong>{unlinked(data.organizationName)}</Strong>. Relic is where the organization keeps
          its API keys and passwords. Sign in with this email address to accept within 7 days.
        </Paragraph>
        <Action href={links.invitation(data.invitationId)}>View invitation</Action>
        <Paragraph>If you don&apos;t know the sender, ignore this email.</Paragraph>
      </>
    ),
  }),

  [EmailKind.InvitationAccepted]: (data) => ({
    subject: `${plainText(data.memberName)} joined ${plainText(data.organizationName)}`,
    preview: "They accepted your invitation.",
    body: (
      <>
        <Rows
          rows={[
            { label: "Email", value: data.memberEmail },
            { label: "Role", value: data.role },
          ]}
        />
        <Paragraph>
          They can open a shared project after someone with its key approves them.
        </Paragraph>
        <Action href={links.organization(data.organizationId)}>Open organization</Action>
      </>
    ),
  }),

  [EmailKind.KeyRotationNeeded]: (data) => {
    const { projects, removedEmail } = data;
    const more = projects.length - MAX_LISTED_PROJECTS;
    return {
      subject:
        projects.length === 1
          ? `Rotate the key of ${plainText(projects[0]!.name)}`
          : `Rotate the keys of ${projects.length} projects`,
      preview: `${removedEmail ?? "Someone"} lost access.`,
      body: (
        <>
          <Paragraph>
            <Strong>{removedEmail ?? "Someone"}</Strong> lost access and can&apos;t open{" "}
            {projects.length === 1 ? "this project" : "these projects"} anymore. A rotation replaces
            the old key, which they may still have. Only your device can do it.
          </Paragraph>
          <Rows
            wideLabel
            rows={projects.slice(0, MAX_LISTED_PROJECTS).map((project) => ({
              label: unlinked(project.name),
              value: project.isNewOwner ? "You own it now" : "",
            }))}
          />
          {more > 0 && <Paragraph>And {more} more.</Paragraph>}
          <Commands commands={["relic org rotations"]} />
        </>
      ),
    };
  },

  [EmailKind.CredentialsExpiring]: ({ credentials }) => ({
    subject:
      credentials.length === 1
        ? `${plainText(credentials[0]!.name)} expires on ${formatDate(credentials[0]!.expiresAt)}`
        : `${credentials.length} credentials expire within 7 days`,
    preview: "Replace it before your builds stop.",
    body: (
      <>
        <Paragraph>
          After that date, builds and scripts that use{" "}
          {credentials.length === 1 ? "it" : "one of them"} can&apos;t read secrets. Create a new
          one, put it where the old one is used, then revoke the old one.
        </Paragraph>
        <Rows
          wideLabel
          rows={credentials.map((credential) => ({
            label: (
              <>
                {unlinked(credential.name)}
                <br />
                <span className="gray" style={{ color: "#666666", fontSize: "13px" }}>
                  {credential.type === "api-key" ? "API key" : "Service account"}
                  {credential.projectName && ` in ${unlinked(credential.projectName)}`}
                </span>
              </>
            ),
            value: formatDate(credential.expiresAt),
            tone: "amber" as const,
          }))}
        />
        <Action href={links.dashboard()}>Open dashboard</Action>
      </>
    ),
  }),

  [EmailKind.RotationDigest]: (data) => {
    const { overdue, overdueCount, dueSoonCount } = data;
    return {
      subject: `${count(overdueCount, "secret is", "secrets are")} overdue for rotation`,
      preview: overdue.map((item) => item.key).join(", "),
      footnote: (
        <>
          You turned on this weekly email.{" "}
          <TextLink href={links.settings()}>Turn it off in settings</TextLink>
        </>
      ),
      body: (
        <>
          {dueSoonCount > 0 && (
            <Paragraph>
              {dueSoonCount} more {dueSoonCount === 1 ? "is" : "are"} due soon.
            </Paragraph>
          )}
          <Rows
            wideLabel
            rows={overdue.map((item) => ({
              label: (
                <>
                  <Code>{item.key}</Code>
                  <br />
                  <span className="gray" style={{ color: "#666666", fontSize: "13px" }}>
                    {[item.projectName, item.environmentName, item.folderName]
                      .filter((name) => name !== undefined)
                      .map((name) => unlinked(name))
                      .join(" / ")}
                  </span>
                </>
              ),
              value: `${item.ageDays} of ${count(item.rotateEveryDays, "day")}`,
              tone: "red" as const,
            }))}
          />
          {overdueCount > overdue.length && (
            <Paragraph>And {overdueCount - overdue.length} more.</Paragraph>
          )}
          <Action href={links.dashboard()}>Open dashboard</Action>
        </>
      ),
    };
  },

  [EmailKind.AuditWebhookFailing]: (data) => ({
    subject: "Your audit webhook doesn't answer",
    preview: `${plainText(data.host, 120)} missed an event.`,
    body: (
      <>
        <Paragraph>
          We tried 5 times to deliver an event and gave up. New events are still sent. The missed
          ones are in the activity log, where you can export them.
        </Paragraph>
        <Rows
          rows={[
            { label: "Address", value: unlinked(data.host, 120) },
            !!data.error && { label: "Error", value: unlinked(data.error, 200), tone: "red" },
          ]}
        />
        <Action href={links.activity()}>Open activity</Action>
      </>
    ),
  }),
};
