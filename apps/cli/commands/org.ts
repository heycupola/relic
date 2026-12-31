import { api, type Id } from "@repo/backend";
import { buildProjectKeyGrants, type ProjectKeyGrant } from "@repo/crypto";
import { trackEvent } from "@repo/logger";
import { type Command, Option } from "commander";
import { fingerprintPublicKey, toTerminalText } from "../lib/access-request";
import { getApi, type OrganizationAccess } from "../lib/api";
import { NO_KEYS_MESSAGE } from "../lib/cli";
import {
  DesktopConsentError,
  type DesktopFlags,
  guardedMode,
  needsTerminalMessage,
} from "../lib/desktop-consent";
import { printJson } from "../lib/json";
import {
  confirmAction,
  createSpinner,
  defaultResourceDeps,
  requireUserSession,
  type ResourceCommandDeps,
  ResourceCommandError,
  reportResourceError,
  resolveOrganization,
} from "../lib/resources";
import * as ui from "../lib/ui";
import { defaultMemberDeps, type MemberDeps, prepareRotation, withTransientRetry } from "./member";

const APPROVE_WHAT = "Approving members";
const MAX_GRANTS_PER_CALL = 100;

export interface OrganizationProjectRow {
  id: string;
  name: string;
  organizationAccess: OrganizationAccess;
  memberCount: number;
  role: string | null;
  canManage: boolean;
}

export interface WaitingMember {
  userId: string;
  email: string;
  name: string;
  /** Null until they set a master password. */
  publicKey: string | null;
}

export interface PendingGrant {
  projectId: string;
  projectName: string;
  organizationId: string;
  keyVersion: number;
  encryptedProjectKey: string;
  members: WaitingMember[];
}

export interface PendingRotation {
  id: string;
  projectId: string;
  projectName: string;
  revokedUserEmail: string | null;
  requestedAt: number;
}

export interface OrgApi {
  listOrganizationProjects(
    organizationId: string,
  ): Promise<{ canAddProjects: boolean; projects: OrganizationProjectRow[] }>;
  listPendingKeyGrants(organizationId: string): Promise<PendingGrant[]>;
  grantProjectKeys(args: {
    projectId: string;
    keyVersion: number;
    grants: ProjectKeyGrant[];
  }): Promise<{ granted: number }>;
  listPendingKeyRotations(): Promise<PendingRotation[]>;
}

export interface OrgCommandDeps extends ResourceCommandDeps {
  org: OrgApi;
  member: Pick<
    MemberDeps,
    | "api"
    | "unlockProjectKey"
    | "buildRotationPayload"
    | "sleep"
    | "askText"
    | "isInteractive"
    | "isCi"
    | "assertDesktopAllowed"
    | "readTicket"
    | "requestConsent"
  >;
}

export function createOrgApi(): OrgApi {
  const client = () => getApi();
  return {
    listOrganizationProjects: (organizationId) =>
      client().withClient((convex) =>
        convex.query(api.organizationProject.listOrganizationProjects, { organizationId }),
      ),
    async listPendingKeyGrants(organizationId) {
      const result = await client().withClient((convex) =>
        convex.query(api.organizationProject.listPendingKeyGrants, { organizationId }),
      );
      return result.projects;
    },
    grantProjectKeys: (args) =>
      client().withClient((convex) =>
        convex.mutation(api.organizationProject.grantProjectKeys, {
          ...args,
          projectId: args.projectId as Id<"project">,
        }),
      ),
    async listPendingKeyRotations() {
      const result = await client().withClient((convex) =>
        convex.query(api.organization.listPendingKeyRotations, {}),
      );
      return result.rotations;
    },
  };
}

export const defaultOrgDeps: OrgCommandDeps = {
  ...defaultResourceDeps,
  org: createOrgApi(),
  member: defaultMemberDeps,
};

export interface OrgOptions {
  org?: string;
  json?: boolean;
}

export interface OrgApproveOptions extends OrgOptions, DesktopFlags {
  project?: string;
  /** Accepted for old scripts. It skips nothing. */
  yes?: boolean;
}

export interface OrgRotateOptions {
  json?: boolean;
  yes?: boolean;
}

export async function orgList(
  options: Pick<OrgOptions, "json"> = {},
  deps: OrgCommandDeps = defaultOrgDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Loading organizations...");
  try {
    await requireUserSession(deps);
    const organizations = await deps.api().listOrganizations();
    trackEvent("cli_command_executed", { command: "org", action: "list", json });
    spinner.stop();
    if (json) {
      printJson({
        organizations: organizations.map(({ id, name, slug, role }) => ({ id, name, slug, role })),
      });
    } else if (organizations.length === 0) {
      ui.out.note("You're not a member of any organization");
    } else {
      ui.out.table(
        [
          { header: "NAME" },
          { header: "SLUG", style: ui.secondary },
          { header: "ROLE" },
          { header: "ID", style: ui.secondary },
        ],
        organizations.map((item) => [item.name, item.slug, item.role, item.id]),
      );
    }
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function orgProjects(
  options: OrgOptions = {},
  deps: OrgCommandDeps = defaultOrgDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Loading projects...");
  try {
    await requireUserSession(deps);
    const organization = await resolveOrganization(deps.api(), options.org);
    const { projects } = await deps.org.listOrganizationProjects(organization.id);
    trackEvent("cli_command_executed", { command: "org", action: "projects", json });
    spinner.stop();
    if (json) {
      printJson({
        organization: { id: organization.id, name: organization.name },
        projects: projects.map((project) => ({
          id: project.id,
          name: project.name,
          organizationAccess: project.organizationAccess,
          memberCount: project.memberCount,
          role: project.role,
        })),
      });
    } else if (projects.length === 0) {
      ui.out.note(`No projects in "${organization.name}"`);
    } else {
      ui.out.table(
        [
          { header: "NAME" },
          { header: "YOUR ROLE" },
          { header: "EVERY MEMBER" },
          { header: "PEOPLE", align: "right" },
          { header: "ID", style: ui.secondary },
        ],
        projects.map((project) => [
          project.name,
          project.role ?? "waiting for access",
          project.organizationAccess,
          String(project.memberCount),
          project.id,
        ]),
      );
    }
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function orgWaiting(
  options: OrgOptions = {},
  deps: OrgCommandDeps = defaultOrgDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Loading members...");
  try {
    await requireUserSession(deps);
    const organization = await resolveOrganization(deps.api(), options.org);
    const pending = await deps.org.listPendingKeyGrants(organization.id);
    trackEvent("cli_command_executed", { command: "org", action: "waiting", json });
    spinner.stop();
    if (json) {
      printJson({
        organization: { id: organization.id, name: organization.name },
        projects: pending.map((project) => ({
          id: project.projectId,
          name: project.projectName,
          members: project.members.map((member) => ({
            email: member.email,
            name: member.name,
            canApprove: member.publicKey !== null,
          })),
        })),
      });
    } else if (pending.length === 0) {
      ui.out.note("Nobody is waiting for access");
    } else {
      ui.out.table(
        [
          { header: "PROJECT" },
          { header: "EMAIL" },
          { header: "NAME", style: ui.secondary },
          { header: "STATUS" },
        ],
        pending.flatMap((project) =>
          project.members.map((member) => [
            project.projectName,
            member.email,
            member.name,
            member.publicKey ? "ready to approve" : "hasn't set a master password",
          ]),
        ),
      );
      ui.out.blank();
      ui.out.hint("Give them access with `relic org approve`");
    }
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

function isProject(item: { id: string; name: string }, reference: string): boolean {
  return item.id.toLowerCase() === reference || item.name.toLowerCase() === reference;
}

/** A pending grant whose members all have a key. */
interface ReadyGrant extends PendingGrant {
  members: Array<WaitingMember & { publicKey: string }>;
}

/** Keeps the people who can receive a key now, narrowed to the given emails and project. */
export function selectGrants(
  pending: PendingGrant[],
  emails: string[],
  project?: string,
): ReadyGrant[] {
  const wanted = new Set(emails.map((email) => email.trim().toLowerCase()));
  const reference = project?.trim().toLowerCase();
  return pending
    .filter(
      (item) => !reference || isProject({ id: item.projectId, name: item.projectName }, reference),
    )
    .map((item) => ({
      ...item,
      members: item.members.filter(
        (member): member is WaitingMember & { publicKey: string } =>
          member.publicKey !== null &&
          (wanted.size === 0 || wanted.has(member.email.toLowerCase())),
      ),
    }))
    .filter((item) => item.members.length > 0);
}

/** A project where nobody waits is not among the pending ones, so all of them are asked for. */
async function requireProject(
  org: OrgApi,
  organizationId: string,
  pending: PendingGrant[],
  project: string,
): Promise<void> {
  const reference = project.trim().toLowerCase();
  if (pending.some((item) => isProject({ id: item.projectId, name: item.projectName }, reference)))
    return;
  const { projects } = await org.listOrganizationProjects(organizationId);
  if (projects.some((item) => isProject(item, reference))) return;
  throw new ResourceCommandError(
    `Project "${ui.toTerminalText(project.trim())}" not found. Check \`relic org projects\`.`,
    "project_not_found",
  );
}

/** What the person approves. The fingerprints bind it to the keys that receive the project key. */
async function orgApproveAction(
  organization: { id: string; name: string },
  selected: ReadyGrant[],
) {
  return {
    kind: "org.approve",
    organizationId: organization.id,
    organizationName: organization.name,
    projects: await Promise.all(
      selected.map(async (item) => ({
        projectId: item.projectId,
        projectName: item.projectName,
        keyVersion: item.keyVersion,
        members: await Promise.all(
          item.members.map(async (member) => ({
            userId: member.userId,
            email: member.email,
            name: member.name,
            keyFingerprint: await fingerprintPublicKey(member.publicKey),
          })),
        ),
      })),
    ),
  };
}

type OrgApproveAction = Awaited<ReturnType<typeof orgApproveAction>>;

function renderOrgApproveReview(action: OrgApproveAction): void {
  for (const project of action.projects) {
    ui.out.tree({
      label: toTerminalText(project.projectName),
      children: project.members.map((member) => ({
        label: `${toTerminalText(member.email)}${ui.GUTTER}${ui.secondary(toTerminalText(member.name))}`,
      })),
    });
    ui.out.blank();
  }
  ui.out.hint("They can then decrypt the secrets of these projects.");
  ui.out.blank();
}

/** One person is confirmed by email. Several are confirmed by how many they are. */
function approveQuestion(action: OrgApproveAction): { question: string; expected: string } {
  const emails = new Map(
    action.projects.flatMap((project) =>
      project.members.map((member) => [member.userId, member.email] as const),
    ),
  );
  const [email] = emails.values();
  if (emails.size === 1 && email !== undefined) {
    return {
      question: `Type ${toTerminalText(email)} to give them the project keys (anything else cancels)`,
      expected: email,
    };
  }
  return {
    question: `Type ${emails.size} to give these ${emails.size} people the project keys (anything else cancels)`,
    expected: String(emails.size),
  };
}

export async function orgApprove(
  emails: string[],
  options: OrgApproveOptions = {},
  deps: OrgCommandDeps = defaultOrgDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Loading members...");
  try {
    const mode = guardedMode(options, APPROVE_WHAT);
    if (mode === "terminal" && (!deps.member.isInteractive() || deps.member.isCi())) {
      throw new ResourceCommandError(needsTerminalMessage(APPROVE_WHAT));
    }
    let ticket = "";
    if (mode === "desktop") {
      deps.member.assertDesktopAllowed();
      ticket = await deps.member.readTicket();
    }

    await requireUserSession(deps);
    const organization = await resolveOrganization(deps.api(), options.org);
    const pending = await deps.org.listPendingKeyGrants(organization.id);
    if (options.project !== undefined) {
      // An empty name, such as from an unset variable, would select every project.
      if (!options.project.trim()) {
        throw new ResourceCommandError("--project needs a name or an ID.", "invalid_option");
      }
      await requireProject(deps.org, organization.id, pending, options.project);
    }
    const selected = selectGrants(pending, emails, options.project);

    const found = new Set(
      selected.flatMap((item) => item.members.map((member) => member.email.toLowerCase())),
    );
    const missing = emails.filter((email) => !found.has(email.trim().toLowerCase()));
    if (missing.length > 0) {
      throw new ResourceCommandError(
        `Not ready to approve: ${missing.join(", ")}. Check \`relic org waiting\`.`,
        "invalid_option",
      );
    }
    if (selected.length === 0) {
      spinner.stop();
      if (mode === "review") printJson({ action: await orgApproveAction(organization, []) });
      else if (json) printJson({ status: "approved", projects: [] });
      else ui.out.note("Nobody is ready to approve");
      return;
    }

    const user = await deps.api().getFullUser();
    if (!user.encryptedPrivateKey || !user.salt) throw new ResourceCommandError(NO_KEYS_MESSAGE);

    const action = await orgApproveAction(organization, selected);
    if (mode === "review") {
      spinner.stop();
      printJson({ action });
      return;
    }
    if (mode === "desktop") {
      await deps.member.requestConsent(action, ticket);
    } else {
      spinner.stop();
      renderOrgApproveReview(action);
      const { question, expected } = approveQuestion(action);
      const answer = await deps.member.askText(question);
      if (answer?.trim().toLowerCase() !== expected.toLowerCase()) {
        ui.out.note("Cancelled. Nobody got access.");
        return;
      }
    }

    // The keys come from `selected`, which the action was made from. Loading the members again
    // here could give the project key to a public key that nobody confirmed.
    spinner.start("Encrypting project keys...");
    let granted = 0;
    for (const item of selected) {
      const projectKey = await deps.member.unlockProjectKey(
        item.encryptedProjectKey,
        user.encryptedPrivateKey,
        user.salt,
        user.publicKey,
      );
      const grants = await buildProjectKeyGrants(projectKey, item.members);
      for (let start = 0; start < grants.length; start += MAX_GRANTS_PER_CALL) {
        const result = await deps.org.grantProjectKeys({
          projectId: item.projectId,
          keyVersion: item.keyVersion,
          grants: grants.slice(start, start + MAX_GRANTS_PER_CALL),
        });
        granted += result.granted;
      }
    }

    trackEvent("cli_command_executed", { command: "org", action: "approve", json, granted });
    if (json) {
      spinner.stop();
      printJson({
        status: "approved",
        projects: selected.map((item) => ({
          id: item.projectId,
          name: item.projectName,
          members: item.members.map((member) => member.email),
        })),
      });
    } else {
      spinner.succeed(`Gave access ${granted === 1 ? "once" : `${granted} times`}`);
    }
  } catch (err) {
    const failure =
      err instanceof DesktopConsentError ? new ResourceCommandError(err.message, err.code) : err;
    return reportResourceError(failure, json, spinner, deps);
  }
}

export async function orgRotations(
  options: Pick<OrgOptions, "json"> = {},
  deps: OrgCommandDeps = defaultOrgDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Loading key rotations...");
  try {
    await requireUserSession(deps);
    const rotations = await deps.org.listPendingKeyRotations();
    trackEvent("cli_command_executed", { command: "org", action: "rotations", json });
    spinner.stop();
    if (json) {
      printJson({
        rotations: rotations.map((rotation) => ({
          projectId: rotation.projectId,
          projectName: rotation.projectName,
          removedEmail: rotation.revokedUserEmail,
          requestedAt: new Date(rotation.requestedAt).toISOString(),
        })),
      });
    } else if (rotations.length === 0) {
      ui.out.note("No project key is waiting for a rotation");
    } else {
      ui.out.table(
        [
          { header: "PROJECT" },
          { header: "REMOVED" },
          { header: "SINCE", style: ui.secondary },
          { header: "PROJECT ID", style: ui.secondary },
        ],
        rotations.map((rotation) => [
          rotation.projectName,
          rotation.revokedUserEmail ?? "unknown",
          new Date(rotation.requestedAt).toISOString().slice(0, 10),
          rotation.projectId,
        ]),
      );
      ui.out.blank();
      ui.out.hint("Finish one with `relic org rotate <project>`");
    }
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function orgRotate(
  projectReference: string,
  options: OrgRotateOptions = {},
  deps: OrgCommandDeps = defaultOrgDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Loading key rotations...");
  try {
    await requireUserSession(deps);
    const reference = projectReference.trim().toLowerCase();
    const matches = (await deps.org.listPendingKeyRotations()).filter(
      (item) =>
        item.projectId.toLowerCase() === reference || item.projectName.toLowerCase() === reference,
    );
    const projectIds = new Set(matches.map((item) => item.projectId));
    if (projectIds.size > 1) {
      throw new ResourceCommandError(
        `Multiple projects are named "${projectReference}". Use a project ID from \`relic org rotations\`.`,
        "invalid_option",
      );
    }
    const rotation = matches[0];
    if (!rotation) {
      throw new ResourceCommandError(
        `No key rotation is waiting for "${projectReference}".`,
        "project_not_found",
      );
    }

    spinner.stop();
    const confirmed = await confirmAction(
      `Rotate the key of "${rotation.projectName}"? This re-encrypts all secrets and cannot be undone.`,
      options,
      deps,
    );
    if (!confirmed) {
      ui.out.note("Cancelled. Nothing was rotated.");
      return;
    }

    spinner.start("Rotating project key...");
    const members = await deps.member.api.listMembers(rotation.projectId);
    // The person who was removed has no active share left, so every listed member keeps access.
    const payload = await prepareRotation(deps.member, {
      projectId: rotation.projectId,
      members,
      revokedShareId: "",
    });
    await withTransientRetry(
      () =>
        deps.member.api.completePendingKeyRotation({ pendingRotationId: rotation.id, ...payload }),
      deps.member.sleep,
    );

    trackEvent("cli_command_executed", { command: "org", action: "rotate", json });
    if (json) {
      spinner.stop();
      printJson({
        status: "rotated",
        project: { id: rotation.projectId, name: rotation.projectName },
      });
    } else {
      spinner.succeed(`Rotated the key of "${rotation.projectName}"`);
    }
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

const ORG_HELP = `
An organization's admins can open every project it owns, and a project can also be
open to every member. Relic's servers never have a project key, so someone who has
it must give it to new members from their own device: \`relic org waiting\` shows
who needs access and \`relic org approve\` encrypts the key for them.

Invite and remove members in the web dashboard.

Examples:
  $ relic org list
  $ relic org projects --org cupola
  $ relic org waiting --json
  $ relic org approve alice@example.com
  $ relic org approve --project api
  $ relic org rotate api --yes`;

export function registerOrgCommands(program: Command): void {
  const org = program
    .command("org")
    .description("See organization projects and give members access")
    .addHelpText("after", ORG_HELP);
  const orgFlag = ["--org <organization>", "Organization ID, slug, or name"] as const;
  const jsonFlag = ["--json", "Output machine-readable JSON"] as const;

  org
    .command("list")
    .description("List your organizations")
    .option(...jsonFlag)
    .action((options: OrgOptions) => orgList(options));

  org
    .command("projects")
    .description("List an organization's projects")
    .option(...orgFlag)
    .option(...jsonFlag)
    .action((options: OrgOptions) => orgProjects(options));

  org
    .command("waiting")
    .description("List members who are waiting for a project key")
    .option(...orgFlag)
    .option(...jsonFlag)
    .action((options: OrgOptions) => orgWaiting(options));

  org
    .command("approve")
    .description("Encrypt project keys for waiting members")
    .argument("[emails...]", "Members to approve (default: everyone who is ready)")
    .option(...orgFlag)
    .option("-p, --project <project>", "Only this project (ID or name)")
    // An old script gets the answer that a person is needed, and not "unknown option".
    .addOption(new Option("-y, --yes", "Has no effect").hideHelp())
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
    .option(...jsonFlag)
    .action((emails: string[], options: OrgApproveOptions) => orgApprove(emails, options));

  org
    .command("rotations")
    .description("List project keys to rotate after someone lost access")
    .option(...jsonFlag)
    .action((options: OrgOptions) => orgRotations(options));

  org
    .command("rotate")
    .description("Finish a waiting key rotation")
    .argument("<project>", "Project ID or name from `relic org rotations`")
    .option("-y, --yes", "Skip the confirmation prompt")
    .option(...jsonFlag)
    .action((project: string, options: OrgRotateOptions) => orgRotate(project, options));
}
