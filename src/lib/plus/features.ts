/**
 * GameVault+ feature copy, adapted from the desktop reference tab.
 *
 * The integrations only run inside the GameVault desktop app, so the web tab
 * explains what the subscription unlocks and keeps the controls disabled with
 * a reason instead of pretending they work in a browser.
 */

export type PlusFeatureId =
  "steam" | "discord" | "cloudSaves" | "playnite" | "themes";

export interface PlusFeatureLink {
  label: string;
  href: string;
}

export interface PlusFeature {
  id: PlusFeatureId;
  title: string;
  docsUrl?: string;
  description: string;
  note?: string;
  desktopControl: string;
  platforms?: "desktop" | "desktop-and-web";
  links?: PlusFeatureLink[];
}

export const PLUS_FEATURES: PlusFeature[] = [
  {
    id: "steam",
    title: "Steam",
    docsUrl: "https://gamevau.lt/docs/gamevault-plus/integrations/steam",
    description:
      "GameVault+ offers seamless integration with Steam through the Steam Sync Integration. When enabled, all your installed games are automatically synced to your Steam Library and appear as Non-Steam Games. Launching these games via Steam will route them through GameVault, ensuring all your custom launch options are preserved.",
    desktopControl:
      "Switch the sync on or off on this card in the GameVault desktop app. Restart Steam after enabling it to see the games.",
  },
  {
    id: "discord",
    title: "Discord",
    docsUrl: "https://gamevau.lt/docs/gamevault-plus/integrations/discord",
    description:
      "When enabled, your currently played game will be synced with the Discord Presence. This means that all your discord friends can see what you are currently playing",
    desktopControl:
      "Switch the sync on or off on this card in the GameVault desktop app.",
  },
  {
    id: "cloudSaves",
    title: "Cloud Saves",
    docsUrl: "https://gamevau.lt/docs/gamevault-plus/cloud-saves",
    description:
      "Automatically backs up and restores your latest savefiles via your GameVault Server, ensuring seamless transitions between installations and devices.",
    note: "Requires GameVault Server with savefiles feature enabled.",
    desktopControl:
      "Cloud save sync and custom Ludusavi manifests are configured in the GameVault desktop app.",
  },
  {
    id: "themes",
    title: "Community themes",
    docsUrl: "https://gamevau.lt/docs/gamevault-plus/themes",
    description:
      "Browse the community library or import a .gvtheme file and give GameVault an entirely new look. Themes only change colours, so they are safe to share and easy to edit.",
    desktopControl:
      "Import and manage themes under Settings → Appearance → Community themes.",
    platforms: "desktop-and-web",
  },
  {
    id: "playnite",
    title: "Playnite",
    description:
      "GameVault+ integrates seamlessly with Playnite using our Playnite Library Extension",
    desktopControl: "",
    links: [
      {
        label: "Download Playnite Extension",
        href: "https://playnite.link/addons.html#GameVault_fab8be77-18ab-4e6c-ad3d-89097b492d74",
      },
      {
        label: "Setup Guide",
        href: "https://gamevau.lt/docs/gamevault-plus/integrations/playnite/",
      },
    ],
  },
];
