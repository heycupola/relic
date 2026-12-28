import { EmailKind } from "../types";
import { count, formatTime, plainText, unlinked } from "./format";
import { Action, Commands, Paragraph, Rows, Strong } from "./layout";
import { links, type Templates } from "./template";

const NOT_YOU = "If this wasn't you, write to support@withrelic.com right away.";

export const accountTemplates: Templates<
  | EmailKind.AccountDeleted
  | EmailKind.CredentialCreated
  | EmailKind.DeviceSignedIn
  | EmailKind.PasskeyChanged
  | EmailKind.PasswordChanged
  | EmailKind.SetupReminder
  | EmailKind.Welcome
> = {
  [EmailKind.Welcome]: () => ({
    subject: "Your Relic account is ready",
    preview: "Install the CLI and create your first project.",
    body: (
      <>
        <Paragraph>
          Relic encrypts your secrets on your device before they reach our servers, so we can&apos;t
          read them. Install the CLI, then sign in and create your first project:
        </Paragraph>
        <Commands commands={["relic login", "relic"]} />
        <Action href={links.download()}>Download Relic</Action>
      </>
    ),
  }),

  [EmailKind.SetupReminder]: () => ({
    subject: "Choose a master password to start using Relic",
    preview: "Your account has no encryption keys yet.",
    footnote: "This is the only reminder we send about this.",
    body: (
      <>
        <Paragraph>
          Your account has no encryption keys yet, so you can&apos;t store secrets and nobody can
          share a project with you. The master password creates them on your device.
        </Paragraph>
        <Action href={links.settings()}>Choose master password</Action>
      </>
    ),
  }),

  [EmailKind.PasswordChanged]: (data) => ({
    subject: "Your master password was changed",
    preview: formatTime(data.at),
    body: (
      <>
        <Rows rows={[{ label: "Changed", value: formatTime(data.at) }]} />
        <Paragraph>
          Your other devices ask for the new password the next time they need it. We can&apos;t
          reset it for you, so keep it somewhere safe. {NOT_YOU}
        </Paragraph>
      </>
    ),
  }),

  [EmailKind.PasskeyChanged]: (data) => ({
    subject:
      data.change === "added"
        ? "A passkey was added to your account"
        : "A passkey was removed from your account",
    preview: `${plainText(data.name)}, ${formatTime(data.at)}`,
    body: (
      <>
        <Rows
          rows={[
            { label: "Passkey", value: unlinked(data.name) },
            {
              label: data.change === "added" ? "Added" : "Removed",
              value: formatTime(data.at),
            },
          ]}
        />
        <Paragraph>{NOT_YOU}</Paragraph>
        <Action href={links.settings()}>Review passkeys</Action>
      </>
    ),
  }),

  [EmailKind.DeviceSignedIn]: (data) => ({
    subject: "A new terminal signed in to your account",
    preview: formatTime(data.at),
    body: (
      <>
        <Rows rows={[{ label: "Approved", value: formatTime(data.at) }]} />
        <Paragraph>
          It stays signed in for 30 days and needs your master password to read secrets. {NOT_YOU}
        </Paragraph>
      </>
    ),
  }),

  [EmailKind.CredentialCreated]: (data) => {
    const what = data.type === "api-key" ? "API key" : "service account";
    return {
      subject: data.projectName
        ? `New ${what} for ${plainText(data.projectName)}`
        : `New ${what} on your account`,
      preview: `${plainText(data.name)}, ${formatTime(data.createdAt)}`,
      body: (
        <>
          <Rows
            rows={[
              { label: "Name", value: unlinked(data.name) },
              !!data.creatorEmail && { label: "Created by", value: data.creatorEmail },
              { label: "Created", value: formatTime(data.createdAt) },
              {
                label: "Expires",
                value: data.expiresAt === undefined ? "Never" : formatTime(data.expiresAt),
              },
            ]}
          />
          <Paragraph>If you don&apos;t recognize it, revoke it in the dashboard.</Paragraph>
          <Action href={links.dashboard()}>Open dashboard</Action>
        </>
      ),
    };
  },

  [EmailKind.AccountDeleted]: (data) => ({
    subject: "Your Relic account was deleted",
    preview: "Your projects, secrets and personal data are gone.",
    body: (
      <>
        <Paragraph>
          <Strong>This can&apos;t be undone.</Strong> We removed your secrets, API keys and personal
          data, and cancelled your subscription if you had one.
        </Paragraph>
        {(data.projectsDeleted > 0 || data.sharesRevoked > 0) && (
          <Rows
            rows={[
              data.projectsDeleted > 0 && {
                label: "Deleted",
                value: count(data.projectsDeleted, "project"),
              },
              data.sharesRevoked > 0 && {
                label: "Revoked",
                value: count(data.sharesRevoked, "share"),
              },
            ]}
          />
        )}
      </>
    ),
  }),
};
