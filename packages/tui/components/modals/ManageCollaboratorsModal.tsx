/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useEffect, useState } from "react";
import { useDots } from "../../hooks/useDots";
import { useListNavigation } from "../../hooks/useListNavigation";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import type { ProjectRole, ShareLimits, ShareRole } from "../../types/api";
import { CHAR_LIMITS, PRICING } from "../../utils/constants";
import { Dialog, useDialogLayout } from "../ui/Dialog";
import { wrapText } from "../ui/DialogConfirm";
import { Field } from "../ui/Field";
import type { Hint } from "../ui/Hints";
import { type RowContent, ScrollList } from "../ui/List";
import { clip } from "../ui/segments";
import { Question, questionLayout } from "./Question";

function isValidEmail(email: string): boolean {
  return /^[a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9])?@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z]{2,})+$/.test(
    email,
  );
}

interface Collaborator {
  id: string;
  email: string;
  name: string;
  publicKey: string | null;
  role: ProjectRole;
}

interface ManageCollaboratorsModalProps {
  visible: boolean;
  projectName: string;
  collaborators: Collaborator[];
  pendingEmail?: string | null;
  shareLimits?: ShareLimits | null;
  /**
   * Set while another dialog (payment, checkout) is open. This one steps aside until that one
   * closes, so two dialogs are never on the screen and no key or paste reaches both.
   */
  inputDisabled?: boolean;
  /** Only an organization's project has roles; other collaborators are read-only. */
  hasRoles?: boolean;
  onAdd?: (email: string) => void;
  onSetRole?: (collaborator: Collaborator, role: ShareRole) => void;
  onRevoke?: (collaborator: Collaborator) => void;
  onRevokeWithRotation?: (collaborator: Collaborator) => void;
  onClose: () => void;
}

type Entry = { kind: "person"; person: Collaborator } | { kind: "adding"; email: string };

const WIDTH = 68;
const MAX_VISIBLE = 8;
/** Rows the list has from the start, so a first collaborator or two do not resize the dialog. */
const MIN_VISIBLE = 4;

const ROLES = "Editors can change secrets. Viewers can read them.";
const REVOKE =
  "Rotating the project key locks out any copy of it they kept. Revoking alone leaves a copied key valid.";

/** What the plan includes and what one more costs. Said here once, over the list. */
function includedText(count: number, shareLimits: ShareLimits | null | undefined): string {
  if (!shareLimits) return "";
  if (!shareLimits.hasPro) return "Collaborators need the Pro plan.";
  const limit = shareLimits.freeShareLimit;
  if (shareLimits.canPurchaseShares === false) return `${count} of ${limit} collaborators.`;
  const price = PRICING.collaboratorPrice;
  return count > limit
    ? `${limit} included and ${count - limit} more at ${price} each.`
    : `${count} of ${limit} included, then ${price} each.`;
}

export function ManageCollaboratorsModal({
  visible,
  projectName,
  collaborators,
  onClose,
  hasRoles = false,
  onAdd,
  onSetRole,
  onRevoke,
  onRevokeWithRotation,
  pendingEmail,
  shareLimits,
  inputDisabled = false,
}: ManageCollaboratorsModalProps) {
  const theme = useTheme();
  const { isRunning } = useTaskQueue();
  const [creatingCollab, setCreatingCollab] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState<Collaborator | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);

  // The project key is encrypted for the new collaborator.
  const dots = useDots("Encrypting the project key", pendingEmail ? "running" : "off");

  const layout = useDialogLayout({
    width: WIDTH,
    // One line on what is included, a gap, and the list with a row for someone being added.
    rows: 2 + Math.min(MAX_VISIBLE, Math.max(MIN_VISIBLE, collaborators.length + 1)),
  });
  const included = hasRoles ? ROLES : includedText(collaborators.length, shareLimits);
  // A short terminal gives the rows of the sentence over the list to the list, and so does a
  // plan whose limits could not be loaded: an empty line would leave a hole under the title.
  const showsIncluded = layout.rows >= 4 && included !== "";
  const listRows = Math.max(1, layout.rows - (showsIncluded ? 2 : 0));
  const list = useListNavigation({ items: collaborators, pageSize: listRows });
  const selectedIndex = list.selectedIndex;

  useEffect(() => {
    setConfirmingDelete((current) =>
      current && collaborators.some((c) => c.id === current.id) ? current : null,
    );
  }, [collaborators]);

  const inputLocked = !visible || isRunning || inputDisabled;

  const stopAdding = () => {
    setCreatingCollab(false);
    setEmailError(null);
  };

  const submitEmail = (email: string) => {
    if (!email) {
      setEmailError("An email is required.");
      return;
    }
    if (!isValidEmail(email)) {
      setEmailError("This is not a valid email.");
      return;
    }
    onAdd?.(email);
    stopAdding();
  };

  useKeyboard((key) => {
    if (inputLocked) return;

    if (confirmingDelete) {
      // Enter does nothing here, so a held key cannot revoke.
      if (key.name === "y" || key.name === "r") {
        onRevokeWithRotation?.(confirmingDelete);
        setConfirmingDelete(null);
      } else if (key.name === "s") {
        onRevoke?.(confirmingDelete);
        setConfirmingDelete(null);
      } else if (key.name === "n" || key.name === "escape") {
        setConfirmingDelete(null);
      }
      return;
    }

    // The field takes the keys while an email is typed.
    if (creatingCollab) return;

    if (key.name === "escape") {
      onClose();
    } else if (key.name === "n") {
      setCreatingCollab(true);
      setEmailError(null);
    } else if (collaborators.length === 0) {
      return;
    } else if (key.name === "k" || key.name === "up") {
      list.moveUp();
    } else if (key.name === "j" || key.name === "down") {
      list.moveDown();
    } else if (key.name === "d") {
      const collab = collaborators[selectedIndex];
      if (collab && collab.role !== "admin") setConfirmingDelete(collab);
    } else if (key.name === "e" && hasRoles) {
      const collab = collaborators[selectedIndex];
      if (collab && collab.role !== "admin") {
        onSetRole?.(collab, collab.role === "editor" ? "viewer" : "editor");
      }
    }
  });

  if (!visible || inputDisabled) return null;

  if (confirmingDelete) {
    return (
      <Dialog title={`Revoke ${confirmingDelete.email}?`} layout={questionLayout(layout)}>
        <Question
          width={layout.inner}
          rows={questionLayout(layout).rows}
          message={REVOKE}
          keys={[
            { key: "y", label: "revoke and rotate key", destructive: true },
            { key: "s", label: "revoke only" },
            { key: "n", label: "cancel" },
          ]}
        />
      </Dialog>
    );
  }

  if (creatingCollab) {
    const sentence = wrapText(
      `They get access to ${clip(projectName, 24)}. The project key is encrypted for them on this device.`,
      layout.inner,
    );
    // The field and the row under it come first. The sentence is shown whole or not at all.
    const label = sentence.length + 3 <= layout.rows ? sentence : [];
    return (
      <Dialog title="Add collaborator" layout={layout} hints={[{ key: "enter", label: "add" }]}>
        {label.map((line, index) => (
          <text key={index} fg={theme.muted} wrapMode="none">
            {line}
          </text>
        ))}
        {label.length > 0 && <box height={1} />}
        <Field
          width={layout.inner}
          placeholder="Email"
          maxLength={CHAR_LIMITS.email}
          focused={!inputLocked}
          allowEmpty
          resubmit
          onChange={() => setEmailError(null)}
          onSubmit={submitEmail}
          onCancel={stopAdding}
        />
        <box height={1}>
          {emailError && (
            <text fg={theme.error} wrapMode="none">
              {clip(emailError, layout.inner)}
            </text>
          )}
        </box>
      </Dialog>
    );
  }

  const selected = collaborators[selectedIndex];
  // Organization admins always have access, so they can't be changed or revoked here.
  const isFixed = !selected || selected.role === "admin";
  const adding = pendingEmail && !collaborators.some((c) => c.email === pendingEmail);
  const busy = isRunning || !!adding;
  const entries: Entry[] = collaborators.map((person) => ({ kind: "person", person }));
  if (adding) entries.push({ kind: "adding", email: pendingEmail });

  // The row of someone being added is the last one, and it is the one to see.
  const offset = adding ? Math.max(0, entries.length - listRows) : list.scrollOffset;

  const hints: Hint[] = [
    { key: "n", label: "add", disabled: busy },
    ...(hasRoles
      ? [
          {
            key: "e",
            label: selected?.role === "editor" ? "make viewer" : "make editor",
            disabled: busy || isFixed,
          },
        ]
      : []),
    { key: "d", label: "revoke", disabled: busy || isFixed },
  ];

  const row = (entry: Entry): RowContent => {
    if (entry.kind === "adding") {
      return {
        left: [
          { text: `${dots} `, tone: "accent" },
          { text: entry.email, tone: "muted" },
        ],
        right: [{ text: "adding", tone: "muted" }],
      };
    }
    const { person } = entry;
    return {
      left: [
        { text: person.email },
        { text: person.name ? `  ${person.name}` : "", tone: "muted" },
      ],
      right: hasRoles ? [{ text: person.role, tone: "muted" }] : [],
    };
  };

  return (
    <Dialog title="Collaborators" layout={layout} hints={hints}>
      {showsIncluded && (
        <>
          <box height={1} paddingLeft={1}>
            <text fg={theme.muted} wrapMode="none">
              {clip(included, layout.inner - 2)}
            </text>
          </box>
          <box height={1} />
        </>
      )}
      {entries.length === 0 ? (
        <box height={1} paddingLeft={1}>
          <text fg={theme.muted} wrapMode="none">
            No collaborators yet.
          </text>
        </box>
      ) : (
        <ScrollList
          items={entries}
          selectedIndex={adding ? -1 : selectedIndex}
          offset={offset}
          width={layout.inner}
          height={listRows}
          row={row}
          itemKey={(entry) => (entry.kind === "person" ? entry.person.id : "adding")}
        />
      )}
    </Dialog>
  );
}
