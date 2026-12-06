import {
  applyTheme,
  selectCustomTheme,
  useThemeStore,
  type ThemeMode,
} from "@/utils/theme";
import { trackEvent } from "@/utils/analytics";
import {
  ComputerDesktopIcon,
  MoonIcon,
  SunIcon,
} from "@heroicons/react/16/solid";
import { Listbox, ListboxLabel, ListboxOption } from "@tw/listbox";
import { useCallback, useMemo } from "react";

const THEME_OPTIONS: {
  value: ThemeMode;
  label: string;
  icon: typeof SunIcon;
}[] = [
  { value: "system", label: "System", icon: ComputerDesktopIcon },
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
];

export default function ThemeSelect({ className }: { className?: string }) {
  const { themes, effective, entitled } = useThemeStore();
  const value =
    effective.kind === "custom"
      ? `custom:${effective.theme.id}`
      : effective.mode;
  const customThemes = useMemo(
    () => (entitled === true ? themes : []),
    [entitled, themes],
  );

  const handleChange = useCallback((next: string) => {
    if (next.startsWith("custom:")) {
      const id = next.slice("custom:".length);
      void selectCustomTheme(id).then((applied) => {
        if (applied) {
          trackEvent("setting_changed", { key: "theme", value: "custom" });
        }
      });
      return;
    }
    applyTheme(next as ThemeMode);
    trackEvent("setting_changed", { key: "theme", value: next });
  }, []);

  return (
    <Listbox
      name="theme"
      value={value}
      onChange={handleChange}
      className={className}
    >
      {THEME_OPTIONS.map((option) => (
        <ListboxOption key={option.value} value={option.value}>
          <option.icon className="size-4" />
          <ListboxLabel>{option.label}</ListboxLabel>
        </ListboxOption>
      ))}
      {customThemes.map((theme) => (
        <ListboxOption key={theme.id} value={`custom:${theme.id}`}>
          <span
            aria-hidden="true"
            className="size-4 shrink-0 rounded-full border border-gv-line"
            style={{
              background: `linear-gradient(135deg, ${theme.colors.background} 0 45%, ${theme.colors.accent} 55% 100%)`,
            }}
          />
          <ListboxLabel>{theme.name}</ListboxLabel>
        </ListboxOption>
      ))}
    </Listbox>
  );
}
