/** @jsxImportSource @opentui/react */
import { Row } from "../ui/List";

interface LoginButtonProps {
  label: string;
  width: number;
  /** The login has started, so enter no longer presses this. */
  pressed?: boolean;
}

/** The one action of the login screen, drawn as the selected row of a list of one. */
export function LoginButton({ label, width, pressed = false }: LoginButtonProps) {
  return <Row width={width} left={[{ text: label }]} selected focused={!pressed} />;
}
