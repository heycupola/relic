/** @jsxImportSource @opentui/react */
import { useEffect, useMemo, useRef } from "react";
import { useThemeControls } from "../../theme/context";
import { DialogSelect } from "./DialogSelect";

/** The themes to pick from. The page behind shows each one as the highlight moves over it. */
export function ThemeDialog({ onClose }: { onClose: () => void }) {
  const controls = useThemeControls();
  const options = useMemo(
    () => controls.themes.map((theme) => ({ value: theme.id, title: theme.label })),
    [controls.themes],
  );

  // The dialog can also go without enter or escape, when another one takes its place. The
  // preview ends with it, unless the theme was chosen.
  const settled = useRef(false);
  const previewRef = useRef(controls.preview);
  previewRef.current = controls.preview;
  useEffect(
    () => () => {
      if (!settled.current) previewRef.current(null);
    },
    [],
  );

  return (
    <DialogSelect
      title="Theme"
      options={options}
      current={controls.current}
      onMove={(option) => controls.preview(option.value)}
      onSelect={(option) => {
        settled.current = true;
        controls.choose(option.value);
        onClose();
      }}
      onClose={() => {
        settled.current = true;
        controls.preview(null);
        onClose();
      }}
    />
  );
}
