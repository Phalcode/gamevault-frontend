import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/context/AuthContext";
import { useOnlineStatus } from "@/context/OfflineContext";
import { Logo } from "@components/Logo";
import {
  ArrowRightStartOnRectangleIcon,
  ChatBubbleLeftRightIcon,
  ChevronUpIcon,
  LifebuoyIcon,
  NewspaperIcon,
  RocketLaunchIcon,
  ShieldExclamationIcon,
  Squares2X2Icon,
  UserGroupIcon,
  UserIcon,
  ArrowDownTrayIcon,
} from "@heroicons/react/16/solid";
import { Cog6ToothIcon } from "@heroicons/react/20/solid";
import { Badge } from "@tw/badge";
import { isTauriApp } from "@/utils/tauri";
import {
  Dropdown,
  DropdownButton,
  DropdownDivider,
  DropdownItem,
  DropdownLabel,
  DropdownMenu,
} from "@tw/dropdown";
import {
  SidebarBody,
  SidebarFooter,
  SidebarHeader,
  SidebarItem,
  SidebarLabel,
  SidebarSection,
  SidebarSpacer,
  Sidebar as TailwindSidebar,
} from "@tw/sidebar";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { GamevaultUserRoleEnum } from "../api";
import { useNews } from "../hooks/useNews";
import { UserEditorModal } from "./admin/UserEditorModal";
import { NewsDialog } from "./news/NewsDialog";
import { maskUser, useStreamerMode } from "@/utils/streamerMode";
import { PLUS_PAGE_PATH, getGameVaultPlusNav } from "@/lib/plus/config";

export function Sidebar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [showNews, setShowNews] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);
  const streamerMode = useStreamerMode();
  const masked = streamerMode && user ? maskUser(user) : null;
  const username = masked?.displayName ?? (user?.username || "Unknown User");
  const email = masked?.email ?? (user?.email || "");
  const avatar = user?.avatar;
  const userAvatarSeed = user?.id != null ? String(user.id) : undefined;
  const { hasNewNews } = useNews();
  const [badgeVisible, setBadgeVisible] = useState(hasNewNews);
  useEffect(() => {
    if (hasNewNews) {
      setBadgeVisible(true);
    }
  }, [hasNewNews]);

  const handleLogout = (e: React.MouseEvent) => {
    e.preventDefault();
    void logout();
    navigate("/library", { replace: true });
  };
  const handleCloseNewsDialog = () => {
    setShowNews(false);
    setBadgeVisible(false);
  };

  const roleVal = user?.role;
  const isAdmin = Number(roleVal) >= Number(GamevaultUserRoleEnum._3);
  const isTauri = isTauriApp();
  const plusNav = getGameVaultPlusNav(isTauri);
  const { isOnline } = useOnlineStatus();
  const isCurrentPath = (path: string) => {
    if (path === "/library") {
      return (
        location.pathname === "/library" ||
        location.pathname.startsWith("/library/")
      );
    }

    return (
      location.pathname === path || location.pathname.startsWith(`${path}/`)
    );
  };

  return (
    <>
      <TailwindSidebar>
        <SidebarHeader>
          <Logo variant="sidebar" height="h-4" />
        </SidebarHeader>
        <SidebarBody data-gamepad-tabs="">
          <SidebarSection>
            <SidebarItem
              href="/library"
              current={isCurrentPath("/library")}
              data-analytics-id="nav.library"
            >
              <Squares2X2Icon />
              <SidebarLabel className="flex justify-between w-full">
                Library
              </SidebarLabel>
            </SidebarItem>
            {isTauri && (
              <SidebarItem
                href="/downloads"
                current={isCurrentPath("/downloads")}
                data-analytics-id="nav.downloads"
              >
                <ArrowDownTrayIcon />
                <SidebarLabel className="flex justify-between w-full">
                  Downloads
                </SidebarLabel>
              </SidebarItem>
            )}
            <SidebarItem
              href={isTauri && !isOnline ? undefined : "/community"}
              current={isCurrentPath("/community")}
              data-analytics-id="nav.community"
              onClick={
                isTauri && !isOnline
                  ? (e: React.MouseEvent) => e.preventDefault()
                  : undefined
              }
              className={
                isTauri && !isOnline ? "opacity-40 cursor-not-allowed" : ""
              }
            >
              <UserGroupIcon />
              <SidebarLabel className="flex justify-between w-full">
                Community
              </SidebarLabel>
            </SidebarItem>
            <SidebarItem
              href="/settings"
              current={isCurrentPath("/settings")}
              data-analytics-id="nav.settings"
            >
              <Cog6ToothIcon />
              <SidebarLabel className="flex justify-between w-full">
                Settings
              </SidebarLabel>
            </SidebarItem>
            {isAdmin ? (
              <SidebarItem
                href={isTauri && !isOnline ? undefined : "/admin"}
                current={isCurrentPath("/admin")}
                data-analytics-id="nav.admin"
                onClick={
                  isTauri && !isOnline
                    ? (e: React.MouseEvent) => e.preventDefault()
                    : undefined
                }
                className={
                  isTauri && !isOnline ? "opacity-40 cursor-not-allowed" : ""
                }
              >
                <ShieldExclamationIcon />
                <SidebarLabel>Administration</SidebarLabel>
              </SidebarItem>
            ) : (
              <SidebarItem
                href="#"
                onClick={(e) => e.preventDefault()}
                className="hidden cursor-not-allowed"
              >
                <ShieldExclamationIcon />
                <SidebarLabel>Administration</SidebarLabel>
              </SidebarItem>
            )}
          </SidebarSection>

          <SidebarSpacer />
          <SidebarSection>
            <SidebarItem href="https://gamevau.lt/docs/intro" target="_blank">
              <LifebuoyIcon />
              <SidebarLabel>Documentation</SidebarLabel>
            </SidebarItem>
            <SidebarItem href="https://discord.gg/NEdNen2dSu" target="_blank">
              <ChatBubbleLeftRightIcon />
              <SidebarLabel>Discord</SidebarLabel>
            </SidebarItem>
            <SidebarItem
              onClick={(e: any) => {
                e.preventDefault();
                setShowNews(true);
              }}
            >
              <NewspaperIcon />
              <SidebarLabel className="flex justify-between w-full items-center">
                News
                {badgeVisible && (
                  <Badge
                    color="amber"
                    className="ml-2 motion-safe:animate-pulse"
                  >
                    New
                  </Badge>
                )}
              </SidebarLabel>
            </SidebarItem>
            <SidebarItem
              href={plusNav.href}
              target={plusNav.external ? "_blank" : undefined}
              current={!plusNav.external && isCurrentPath(PLUS_PAGE_PATH)}
              data-analytics-id="nav.gamevault-plus"
            >
              <RocketLaunchIcon />
              <SidebarLabel>GameVault+</SidebarLabel>
            </SidebarItem>
          </SidebarSection>
        </SidebarBody>
        <SidebarFooter>
          <Dropdown>
            <DropdownButton as={SidebarItem}>
              <span className="flex min-w-0 items-center gap-3">
                <UserAvatar
                  media={avatar}
                  size={40}
                  alt={username}
                  seed={userAvatarSeed}
                />
                <span className="min-w-0">
                  <span
                    translate="no"
                    className="block truncate text-sm/5 font-medium text-gv-text"
                  >
                    {username}
                  </span>
                  {email && (
                    <span
                      translate="no"
                      className="block truncate text-xs/5 font-normal text-gv-muted"
                    >
                      {email}
                    </span>
                  )}
                </span>
              </span>
              <ChevronUpIcon />
            </DropdownButton>
            <DropdownMenu className="min-w-64" anchor="top start">
              <DropdownItem
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setShowEditProfile(true);
                }}
              >
                <UserIcon />
                <DropdownLabel>Edit profile</DropdownLabel>
              </DropdownItem>
              <DropdownDivider />
              <DropdownItem
                href={user?.id ? `/community/${user.id}` : "/community"}
              >
                <UserIcon />
                <DropdownLabel>My profile</DropdownLabel>
              </DropdownItem>
              <DropdownDivider />
              <DropdownItem href="#" onClick={handleLogout}>
                <ArrowRightStartOnRectangleIcon />
                <DropdownLabel>Sign out</DropdownLabel>
              </DropdownItem>
            </DropdownMenu>
          </Dropdown>
        </SidebarFooter>
      </TailwindSidebar>
      {showNews && <NewsDialog onClose={handleCloseNewsDialog} />}
      {showEditProfile && user && (
        <UserEditorModal
          self
          user={user}
          onClose={() => setShowEditProfile(false)}
        />
      )}
    </>
  );
}
