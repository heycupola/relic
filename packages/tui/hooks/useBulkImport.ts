import type { CliRenderer, KeyEvent, TextareaRenderable } from "@opentui/core";
import { createLogger, trackEvent } from "@repo/logger";
import { useMemo, useRef, useState } from "react";
import { editable, printable } from "../components/ui/segments";
import type { Key } from "../types/keyboard";
import type { Secret, SecretScope, SecretValueType } from "../types/models";
import {
  type BulkImportFormat,
  type CollisionInfo,
  collapseJsonValues,
  computeRemovedKeys,
  type EditorValidation,
  envToJson,
  findCollisions,
  jsonToEnv,
  readEnvContent,
  validateBulkImportJson,
  validateEnvContent,
} from "../utils/bulkImport";
import { copyText, getClipboard } from "../utils/clipboard";
import { type ProjectLocation, secretsInView } from "../utils/projectItems";
import { useTaskQueue } from "./useTaskQueue";

const logger = createLogger("tui");

const TAB_TEXT = "  ";
const EMPTY_VALIDATION: EditorValidation = {
  valid: false,
  secrets: [],
  errors: [],
  duplicateKeys: [],
  hasUnreadableLine: false,
};

interface OriginalSecret {
  secretId: string;
  value: string;
  type: SecretValueType;
  scope: SecretScope;
}

interface UseBulkImportOptions {
  visible: boolean;
  location: ProjectLocation;
  allSecrets: Secret[];
  renderer: CliRenderer;
  onClose: () => void;
  updateSecretBulk: (args: {
    environmentId: string;
    folderId?: string;
    secrets: Array<{
      secretId?: string;
      key: string;
      value: string;
      originalValue?: string;
      valueType: SecretValueType;
      scope?: SecretScope;
    }>;
    mode?: "skip" | "overwrite";
  }) => Promise<unknown>;
  deleteSecret: (secretId: string) => Promise<void>;
}

function parseContent(
  content: string,
  format: BulkImportFormat,
  knownTypes: ReadonlyMap<string, SecretValueType>,
  originalValues: ReadonlyMap<string, string>,
): EditorValidation {
  if (format === "env") return validateEnvContent(content, knownTypes);
  const items = collapseJsonValues(JSON.parse(content.trim()), originalValues);
  return { ...validateBulkImportJson(items), hasUnreadableLine: false };
}

export function isSaveKey(key: Key): boolean {
  return (key.name === "s" && (key.ctrl || key.meta)) || (key.name === "return" && key.meta);
}

export function isToggleFormatKey(key: Key): boolean {
  return (key.name === "t" && key.ctrl) || (key.name === "j" && key.meta);
}

// NOTE: Ctrl+C quits the app, so copy takes ⌘C (kitty keyboard protocol), ⌥C, or Ctrl+Shift+C.
export function isCopyKey(key: KeyEvent): boolean {
  return key.name === "c" && (key.super || key.meta || (key.ctrl && key.shift));
}

export function isCutKey(key: KeyEvent): boolean {
  return key.name === "x" && (key.ctrl || key.super || key.meta);
}

export function useBulkImport({
  visible,
  location,
  allSecrets,
  renderer,
  onClose,
  updateSecretBulk,
  deleteSecret,
}: UseBulkImportOptions) {
  const { attemptTask, showSuccess, showError } = useTaskQueue();
  const editorRef = useRef<TextareaRenderable | null>(null);
  const [content, setContent] = useState("");
  const [initialContent, setInitialContent] = useState("");
  const [format, setFormat] = useState<BulkImportFormat>("env");
  const [scopes, setScopes] = useState<Map<string, string>>(new Map());
  const [types, setTypes] = useState<Map<string, SecretValueType>>(new Map());
  const [originals, setOriginals] = useState<Map<string, OriginalSecret>>(new Map());
  const [hiddenCount, setHiddenCount] = useState(0);
  const savingRef = useRef(false);

  const originalValues = useMemo(
    () => new Map([...originals].map(([key, o]) => [key, o.value])),
    [originals],
  );

  const validation = useMemo((): EditorValidation => {
    if (!visible || !content.trim()) return EMPTY_VALIDATION;
    try {
      return parseContent(content, format, types, originalValues);
    } catch {
      return { ...EMPTY_VALIDATION, errors: [{ message: "Invalid JSON syntax" }] };
    }
  }, [visible, content, format, types, originalValues]);

  const collisions = useMemo<CollisionInfo[]>(() => {
    if (!validation.valid) return [];
    const prefilledIds = new Set([...originals.values()].map((o) => o.secretId));
    return findCollisions(
      validation.secrets.map((s) => s.key),
      secretsInView(allSecrets, location),
      prefilledIds,
    );
  }, [validation, originals, allSecrets, location]);

  /** Before the editor mounts the text becomes its initial value; afterwards it is an undoable edit. */
  const setEditorText = (text: string) => {
    setContent(text);
    const editor = editorRef.current;
    if (editor) editor.replaceText(text);
    else setInitialContent(text);
  };

  const readContent = () => editorRef.current?.plainText ?? content;
  const syncContent = () => setContent(editorRef.current?.plainText ?? "");

  const open = (secrets: Secret[], values: ReadonlyMap<string, string>) => {
    const loaded = new Map<string, OriginalSecret>();
    let hidden = 0;
    for (const s of secrets) {
      const value = values.get(s.id);
      if (value === undefined) continue;
      // The editor draws its text raw, so a control character in it would run in the terminal.
      // A secret that is not in `originals` is neither changed nor deleted by a save.
      if (printable(s.key) !== s.key || !editable(value)) {
        hidden += 1;
        continue;
      }
      loaded.set(s.key, {
        secretId: s.id,
        value,
        type: s.type ?? "string",
        scope: s.scope ?? "shared",
      });
    }
    setOriginals(loaded);
    setHiddenCount(hidden);
    setScopes(new Map([...loaded].map(([key, o]) => [key, o.scope])));
    setTypes(new Map([...loaded].map(([key, o]) => [key, o.type])));

    if (loaded.size === 0) {
      // A place without secrets opens empty: a line of example text would be saved as a secret.
      setEditorText("");
    } else {
      const secretsJson = JSON.stringify(
        [...loaded].map(([key, o]) => ({ key, value: o.value, type: o.type, scope: o.scope })),
      );
      setEditorText(jsonToEnv(secretsJson) || "");
    }
    setFormat("env");
  };

  const close = () => {
    onClose();
    setContent("");
    setInitialContent("");
    setOriginals(new Map());
    setScopes(new Map());
    setTypes(new Map());
    setHiddenCount(0);
  };

  /**
   * The other format can hold a character that this one escapes, such as a "\u001b" in JSON.
   * Such a text stays in the format it is in, because the editor would draw the character raw.
   */
  const canShow = (text: string) => {
    if (editable(text)) return true;
    showError("A value has control characters that the other format can't show.");
    return false;
  };

  const toggleFormat = () => {
    const current = readContent().trim();
    if (!current) return;

    if (format === "env") {
      // JSON holds only what can be read, so any other line would be lost.
      if (readEnvContent(current).invalidLines.length > 0) return;
      const json = envToJson(current, scopes, types);
      if (json && json !== "[]" && canShow(json)) {
        setEditorText(json);
        setFormat("json");
      }
      return;
    }

    try {
      const parsed = JSON.parse(current);
      if (Array.isArray(parsed)) {
        const updatedScopes = new Map(scopes);
        const updatedTypes = new Map(types);
        for (const item of parsed) {
          if (item?.key && item?.scope) updatedScopes.set(item.key, item.scope);
          if (item?.key && ["string", "number", "boolean"].includes(item?.type)) {
            updatedTypes.set(item.key, item.type);
          }
        }
        setScopes(updatedScopes);
        setTypes(updatedTypes);
      }
    } catch {
      // Invalid JSON keeps the previous scopes and types
    }
    const env = jsonToEnv(current, originalValues);
    if (env && canShow(env)) {
      setEditorText(env);
      setFormat("env");
    }
  };

  const copySelection = async (cut: boolean) => {
    const editor = editorRef.current;
    const text = editor?.hasSelection() ? editor.getSelectedText() : "";
    if (!editor || !text) return;
    if (!(await copyText(getClipboard(renderer), text))) {
      showError("Couldn't access the clipboard");
      return;
    }
    if (cut) {
      editor.deleteSelection();
      syncContent();
    }
    showSuccess(cut ? "Cut selection" : "Copied selection");
  };

  const save = async () => {
    if (savingRef.current) return;
    const current = readContent();
    const { environmentId } = location;
    if (!current.trim() || !environmentId) return;

    let result: ReturnType<typeof parseContent>;
    try {
      result = parseContent(current, format, types, originalValues);
    } catch (error) {
      logger.debug("Bulk import parse failed:", error);
      return;
    }
    if (!result.valid || result.secrets.length === 0) return;

    const { secrets } = result;
    const keyToSecretId = new Map(secretsInView(allSecrets, location).map((s) => [s.key, s.id]));
    const removedKeys = computeRemovedKeys(
      [...originals.keys()],
      secrets.map((s) => s.key),
    );

    savingRef.current = true;
    try {
      const saved = await attemptTask(`Saving ${secrets.length} secrets...`, async () => {
        await updateSecretBulk({
          environmentId,
          folderId: location.viewLevel === "folder" ? location.folderId || undefined : undefined,
          secrets: secrets.map((s) => {
            const original = originals.get(s.key);
            const secretId = s.secretId || original?.secretId || keyToSecretId.get(s.key);
            return {
              secretId,
              key: s.key,
              value: String(s.value),
              originalValue:
                original && original.secretId === secretId ? original.value : undefined,
              valueType: s.type,
              scope: (s.scope || scopes.get(s.key) || "shared") as SecretScope,
            };
          }),
          mode: "overwrite",
        });

        for (const key of removedKeys) {
          const secretId = originals.get(key)?.secretId;
          if (secretId) await deleteSecret(secretId);
        }
      });

      if (!saved) {
        trackEvent("bulk_import_completed", { success: false });
        return;
      }

      trackEvent("bulk_import_completed", {
        count: secrets.length,
        deleted: removedKeys.length,
        success: true,
      });
      showSuccess(
        removedKeys.length > 0
          ? `${secrets.length} secrets saved, ${removedKeys.length} removed`
          : `${secrets.length} secrets saved`,
      );
      close();
    } finally {
      savingRef.current = false;
    }
  };

  /** Returns true when the key was handled here; any other key is left to the editor. */
  const handleKey = (key: KeyEvent): boolean => {
    if (key.name === "escape") close();
    else if (isToggleFormatKey(key)) toggleFormat();
    else if (isSaveKey(key)) void save();
    else if (isCopyKey(key)) void copySelection(false);
    else if (isCutKey(key)) void copySelection(true);
    else if (key.name === "tab" && !key.ctrl && !key.meta) editorRef.current?.insertText(TAB_TEXT);
    else {
      // NOTE: The editor handles the key after this returns, and undo/redo emit no content change.
      queueMicrotask(syncContent);
      return false;
    }
    return true;
  };

  return {
    open,
    close,
    handleKey,
    editorRef,
    initialContent,
    content,
    syncContent,
    format,
    validation,
    collisions,
    hiddenCount,
  };
}
