/** @jsxImportSource @opentui/react */
import { useMemo } from "react";
import { useThemeControls } from "../../theme/context";
import { DialogSelect } from "./DialogSelect";

/** The themes to pick from. The page behind shows each one as the highlight moves over it. */
export function ThemeDialog({ onClose }: { onClose: () => void }) {
  const controls = useThemeControls();
  const options = useMemo(
    () => controls.themes.map((theme) => ({ value: theme.id, title: theme.label })),
    [controls.themes],
  );

  return (
    <DialogSelect
      title="Theme"
      options={options}
      current={controls.current}
      onMove={(option) => controls.preview(option.value)}
      onSelect={(option) => {
        controls.choose(option.value);
        onClose();
      }}
      onClose={() => {
        controls.preview(null);
        onClose();
      }}
    />
  );
}
