import { Button } from "@/components/tailwind/button";
import { UsersIcon } from "@heroicons/react/24/outline";

type SetLaunchOptionForAllUsersButtonProps = {
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  ariaLabel: string;
};

/**
 * Editor/Admin action that stores one launch option in the game metadata, so
 * every user of this server receives it as the default. Only rendered by the
 * callers for roles that may edit game metadata.
 */
export function SetLaunchOptionForAllUsersButton({
  onClick,
  disabled = false,
  busy = false,
  ariaLabel,
}: SetLaunchOptionForAllUsersButtonProps) {
  return (
    <Button
      type="button"
      color="indigo"
      onClick={onClick}
      disabled={disabled || busy}
      aria-label={ariaLabel}
      className="whitespace-nowrap"
    >
      <UsersIcon aria-hidden="true" />
      {busy ? "Setting…" : "Set for all users"}
    </Button>
  );
}
