import { Button } from "@/components/tailwind/button";
import { useAlertDialog } from "@/context/AlertDialogContext";
import { ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { Listbox, ListboxLabel, ListboxOption } from "@tw/listbox";

type LaunchExecutableSelectProps = {
  executables: string[];
  value: string;
  onChange: (path: string) => void;
};

export function LaunchExecutableSelect({
  executables,
  value,
  onChange,
}: LaunchExecutableSelectProps) {
  const { showAlert } = useAlertDialog();

  const copyPath = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      await showAlert({ title: "Could not copy path", description: value });
      return;
    }
    await showAlert({ title: "Path copied" });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1">
        <Listbox
          name="launchExe"
          aria-label="Launch executable"
          value={value}
          onChange={(path) => onChange(String(path))}
        >
          <ListboxOption value="">
            <ListboxLabel>-- Select executable --</ListboxLabel>
          </ListboxOption>
          {executables.map((exe) => (
            <ListboxOption key={exe} value={exe}>
              <ListboxLabel>
                <span translate="no">{exe}</span>
              </ListboxLabel>
            </ListboxOption>
          ))}
        </Listbox>
      </div>
      <Button
        type="button"
        color="zinc"
        onClick={() => void copyPath()}
        disabled={!value}
        aria-label="Copy launch executable path"
      >
        <ClipboardDocumentIcon aria-hidden="true" />
        Copy Path
      </Button>
    </div>
  );
}
