import { EmailKind } from "../types";
import { formatDuration, formatTime, plainText, unlinked } from "./format";
import { Action, Code, Commands, Paragraph, Rows, Strong } from "./layout";
import { links, type Templates } from "./template";

const MAX_LISTED_KEYS = 10;
const MAX_REASON_LENGTH = 200;

function place(target: { environmentName: string; folderName?: string }) {
  const { environmentName, folderName } = target;
  return unlinked(folderName ? `${environmentName}/${folderName}` : environmentName, 140);
}

function keyList(keys: string[]) {
  if (keys.length === 0) return "Every key";
  const more = keys.length - MAX_LISTED_KEYS;
  return (
    <>
      <Code>{keys.slice(0, MAX_LISTED_KEYS).join(", ")}</Code>
      {more > 0 && ` and ${more} more`}
    </>
  );
}

export const accessTemplates: Templates<
  | EmailKind.AccessDecided
  | EmailKind.AccessRemoved
  | EmailKind.AccessRequested
  | EmailKind.CollaboratorAdded
  | EmailKind.EnvironmentShared
  | EmailKind.ProjectTransferred
  | EmailKind.ProtectedEnvironmentOverride
> = {
  [EmailKind.AccessRequested]: (data) => ({
    subject: `${plainText(data.requesterName)} requests access to ${plainText(data.projectName)}`,
    title: "Access request",
    preview: `${plainText(data.environmentName)}, for ${formatDuration(data.durationMs)}`,
    body: (
      <>
        <Paragraph>
          <Strong>{unlinked(data.requesterName)}</Strong> ({data.requesterEmail}) asks to read
          secrets in <Strong>{unlinked(data.projectName)}</Strong>. The request expires in 7 days.
        </Paragraph>
        <Rows
          rows={[
            { label: "Environment", value: place(data) },
            { label: "Keys", value: keyList(data.keys) },
            { label: "Duration", value: formatDuration(data.durationMs) },
            !!data.reason && { label: "Reason", value: unlinked(data.reason, MAX_REASON_LENGTH) },
          ]}
        />
        <Paragraph>Approve or deny it in your terminal.</Paragraph>
        <Commands
          commands={[
            `relic access approve ${data.requestId}`,
            `relic access deny ${data.requestId}`,
          ]}
        />
      </>
    ),
  }),

  [EmailKind.AccessDecided]: (data) => {
    const project = plainText(data.projectName);
    const approved = data.decision === "approved";
    return {
      subject: {
        approved: `Your access to ${project} is approved`,
        denied: `Your request for ${project} was denied`,
        revoked: `Your temporary access to ${project} was revoked`,
      }[data.decision],
      preview: `${plainText(data.environmentName)}, by ${plainText(data.deciderName)}`,
      body: (
        <>
          <Rows
            rows={[
              { label: "Environment", value: place(data) },
              {
                label: { approved: "Approved by", denied: "Denied by", revoked: "Revoked by" }[
                  data.decision
                ],
                value: unlinked(data.deciderName),
              },
              data.expiresAt !== undefined &&
                approved && { label: "Until", value: formatTime(data.expiresAt) },
            ]}
          />
          {approved && (
            <>
              <Paragraph>
                {data.isProtectedRead
                  ? "Until then, your usual Relic commands can read this environment."
                  : "Run a command with the approved secrets:"}
              </Paragraph>
              {!data.isProtectedRead && (
                <Commands commands={[`relic access run ${data.requestId} -- your-command`]} />
              )}
            </>
          )}
        </>
      ),
    };
  },

  [EmailKind.AccessRemoved]: (data) => {
    const { organizationName, projectName, environmentName, actorName } = data;
    const project = projectName ?? "a project";
    const what =
      organizationName ?? (environmentName ? `${environmentName} in ${project}` : project);
    return {
      subject: organizationName
        ? `You were removed from ${plainText(what)}`
        : `You no longer have access to ${plainText(what)}`,
      preview: organizationName
        ? "You can't open the organization's projects anymore."
        : "Your other projects stay as they are.",
      body: (
        <Paragraph>
          {organizationName ? (
            <>
              You can&apos;t open the organization&apos;s projects anymore. Your account and your
              own projects stay as they are.
            </>
          ) : (
            <>
              {actorName ? <Strong>{unlinked(actorName)}</Strong> : "The owner"} removed your access
              {environmentName && " to this environment"}. Your other projects stay as they are.
            </>
          )}
        </Paragraph>
      ),
    };
  },

  [EmailKind.CollaboratorAdded]: (data) => ({
    subject: `${plainText(data.ownerName)} shared ${plainText(data.projectName)} with you`,
    preview:
      data.role === "editor" ? "You can view and change its secrets." : "You can open it now.",
    body: (
      <>
        <Paragraph>
          {data.role === "editor"
            ? "You can view and change the project's secrets, "
            : "You can open the project's secrets, "}
          in the browser or with the Relic CLI.
        </Paragraph>
        <Action href={links.project(data.projectId)}>Open project</Action>
      </>
    ),
  }),

  [EmailKind.EnvironmentShared]: (data) => ({
    subject: `${plainText(data.ownerName)} shared an environment with you`,
    preview: `${plainText(data.projectName)} / ${plainText(data.environmentName)}`,
    body: (
      <>
        <Paragraph>
          You can run commands with these secrets. You can&apos;t change them or see the rest of the
          project.
        </Paragraph>
        <Rows
          rows={[
            { label: "Project", value: unlinked(data.projectName) },
            { label: "Environment", value: unlinked(data.environmentName) },
            { label: "Secrets", value: data.keyCount },
          ]}
        />
        <Commands commands={[`relic env use ${data.shareId} -- your-command`]} />
      </>
    ),
  }),

  [EmailKind.ProjectTransferred]: (data) => ({
    subject: `You now own ${plainText(data.projectName)}`,
    preview: "The previous owner deleted their Relic account.",
    body: (
      <>
        <Paragraph>
          The previous owner deleted their Relic account, so the project passed to you. Rotate any
          secret that they shouldn&apos;t know anymore.
        </Paragraph>
        <Action href={links.project(data.projectId)}>Open project</Action>
      </>
    ),
  }),

  [EmailKind.ProtectedEnvironmentOverride]: (data) => ({
    subject: `Protected environment opened without approval in ${plainText(data.projectName)}`,
    preview: `By ${plainText(data.requesterName)}: ${plainText(data.reason, MAX_REASON_LENGTH)}`,
    body: (
      <>
        <Paragraph>
          <Strong>{unlinked(data.requesterName)}</Strong>
          {data.requesterEmail && ` (${data.requesterEmail})`} used a break-glass override to read a
          protected environment. The override is in the audit log.
        </Paragraph>
        <Rows
          rows={[
            { label: "Project", value: unlinked(data.projectName) },
            { label: "Environment", value: place(data) },
            { label: "Reason", value: unlinked(data.reason, MAX_REASON_LENGTH) },
            { label: "Until", value: formatTime(data.expiresAt), tone: "amber" },
          ]}
        />
        <Action href={links.projectActivity(data.projectId)}>Open activity</Action>
      </>
    ),
  }),
};
