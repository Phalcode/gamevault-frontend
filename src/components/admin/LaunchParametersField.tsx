import { Input } from "@/components/tailwind/input";
import { SetLaunchOptionForAllUsersButton } from "./SetLaunchOptionForAllUsersButton";

type LaunchParametersFieldProps = {
  value: string;
  onChange: (value: string) => void;
  /**
   * Editor/Admin action: stores the entered parameters in the game metadata, so
   * every user of this server receives them as the default. Without this
   * callback the button is not rendered.
   */
  onSetForAllUsers?: (value: string) => void | Promise<void>;
  /** True while the all-users action is running, so the button stays inert. */
  settingForAllUsers?: boolean;
};

/**
 * Launch parameter input of a game installation, with the same optional
 * all-users action as the executable picker.
 */
export function LaunchParametersField({
  value,
  onChange,
  onSetForAllUsers,
  settingForAllUsers = false,
}: LaunchParametersFieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <Input
        name="launchParams"
        value={value}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
          onChange(e.target.value)
        }
        placeholder="e.g. -fullscreen -width 1920"
      />
      {onSetForAllUsers && (
        <div className="flex flex-wrap items-center gap-2">
          <SetLaunchOptionForAllUsersButton
            onClick={() => void onSetForAllUsers(value)}
            disabled={!value.trim()}
            busy={settingForAllUsers}
            ariaLabel="Set launch parameters for all users"
          />
        </div>
      )}
    </div>
  );
}
