import { EmailKind } from "../types";
import { count, formatTime, plainText, unlinked } from "./format";
import { Action, Commands, Paragraph, Rows, Strong } from "./layout";
import { links, type Templates } from "./template";

const NOT_YOU = "If this wasn't you, write to support@withrelic.com right away.";

const RESET_WITH = {
  recovery_code: "Recovery code",
  passkey: "Passkey",
  device: "A device that had your key",
};

export const accountTemplates: Templates<
  | EmailKind.AccountDeleted
  | EmailKind.CredentialCreated
  | EmailKind.DeviceSignedIn
  | EmailKind.DeviceUnlocked
  | EmailKind.PasskeyChanged
  | EmailKind.PasskeyUnlockAdded
  | EmailKind.PasswordChanged
  | EmailKind.RecoveryCodeChanged
  | EmailKind.RecoveryReminder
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
    subject: data.resetWith ? "Your master password was reset" : "Your master password was changed",
    preview: formatTime(data.at),
    body: (
      <>
        <Rows
          rows={[
            { label: data.resetWith ? "Reset" : "Changed", value: formatTime(data.at) },
            !!data.resetWith && { label: "Opened with", value: RESET_WITH[data.resetWith] },
          ]}
        />
        <Paragraph>
          Your other devices ask for the new password the next time they need it. We can&apos;t
          reset it for you, so keep it somewhere safe. {NOT_YOU}
        </Paragraph>
        {!!data.removed?.length && (
          <>
            <Paragraph>
              Your encryption keys are new, so your{" "}
              {data.removed.includes("recovery_code")
                ? data.removed.includes("passkey")
                  ? "recovery code and your passkeys no longer open"
                  : "recovery code no longer opens"
                : "passkeys no longer open"}{" "}
              your secrets.
            </Paragraph>
            <Action href={links.settings()}>Create recovery code</Action>
          </>
        )}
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

  [EmailKind.PasskeyUnlockAdded]: (data) => ({
    subject: "A passkey can now open your secrets",
    preview: `${plainText(data.name)}, ${formatTime(data.at)}`,
    body: (
      <>
        <Rows
          rows={[
            { label: "Passkey", value: unlinked(data.name) },
            { label: "Allowed", value: formatTime(data.at) },
          ]}
        />
        <Paragraph>It works without your master password. {NOT_YOU}</Paragraph>
        <Action href={links.settings()}>Review passkeys</Action>
      </>
    ),
  }),

  [EmailKind.RecoveryCodeChanged]: (data) => ({
    subject:
      data.change === "created"
        ? "A recovery code was created for your account"
        : `Your recovery code was ${data.change}`,
    preview: formatTime(data.at),
    body: (
      <>
        <Rows
          rows={[
            {
              label: { created: "Created", replaced: "Replaced", removed: "Removed" }[data.change],
              value: formatTime(data.at),
            },
          ]}
        />
        <Paragraph>
          {data.change === "removed"
            ? "It no longer opens your secrets."
            : "The code opens your secrets without your master password, so keep it somewhere safe."}{" "}
          {data.change === "replaced" && "The old one no longer works. "}
          {NOT_YOU}
        </Paragraph>
        <Action href={links.settings()}>Open settings</Action>
      </>
    ),
  }),

  [EmailKind.RecoveryReminder]: () => ({
    subject: "Create a recovery code for your secrets",
    preview: "Only your master password opens them now.",
    footnote: "This is the only reminder we send about this.",
    body: (
      <>
        <Paragraph>
          Only your master password opens your secrets. If you lose it, nobody can recover them, not
          even us. With a recovery code you can choose a new password.
        </Paragraph>
        <Action href={links.settings()}>Create recovery code</Action>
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
          It stays signed in for 30 days and can&apos;t read secrets until you unlock it. {NOT_YOU}
        </Paragraph>
      </>
    ),
  }),

  [EmailKind.DeviceUnlocked]: (data) => ({
    subject: "Another device can now open your secrets",
    preview: `${plainText(data.deviceName)}, ${formatTime(data.at)}`,
    body: (
      <>
        <Rows
          rows={[
            { label: "Device", value: unlinked(data.deviceName) },
            { label: "Approved", value: formatTime(data.at) },
          ]}
        />
        <Paragraph>It got your encryption key from one of your devices. {NOT_YOU}</Paragraph>
        <Action href={links.activity()}>Open activity</Action>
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
