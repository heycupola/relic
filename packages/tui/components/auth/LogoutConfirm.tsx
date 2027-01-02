/** @jsxImportSource @opentui/react */
import { DialogConfirm } from "../ui/DialogConfirm";

/** Asks before logging out, and says what leaves the device with the session. */
export function LogoutConfirm({
  onConfirm,
  onClose,
}: {
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <DialogConfirm
      title="Log out?"
      message="Your session and saved password or key are removed from this device."
      action="log out"
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
