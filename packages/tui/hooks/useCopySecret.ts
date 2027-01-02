import { useRenderer } from "@opentui/react";
import { useCallback } from "react";
import {
  CLIPBOARD_CLEAR_DELAY_MS,
  clearClipboardIfUnchanged,
  copyText,
  getClipboard,
} from "../utils/clipboard";
import { useTaskQueue } from "./useTaskQueue";

/** Copies something secret and clears the clipboard again after a while. */
export function useCopySecret() {
  const renderer = useRenderer();
  const { showError, showSuccess } = useTaskQueue();
  return useCallback(
    async (text: string, name: string) => {
      const clipboard = getClipboard(renderer);
      if (!(await copyText(clipboard, text))) {
        showError("Couldn't access the clipboard");
        return;
      }
      showSuccess(`Copied ${name} · clears in ${CLIPBOARD_CLEAR_DELAY_MS / 1000}s`);
      setTimeout(() => void clearClipboardIfUnchanged(clipboard, text), CLIPBOARD_CLEAR_DELAY_MS);
    },
    [renderer, showError, showSuccess],
  );
}
