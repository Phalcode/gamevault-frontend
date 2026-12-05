import { describe, expect, it } from "vitest";
import { isDeepLinkAction, parseDeepLink } from "./deepLink";

describe("parseDeepLink", () => {
  it("maps the show command to the game view route", () => {
    expect(parseDeepLink("gamevault://show?gameid=42")).toEqual({
      kind: "show",
      route: "/library/42",
    });
  });

  it("maps the start command to a launch action that auto-installs", () => {
    expect(parseDeepLink("gamevault://start?gameid=42")).toEqual({
      kind: "start",
      gameId: 42,
      autoInstall: true,
    });
  });

  it("honours an explicit autoinstall=false", () => {
    expect(
      parseDeepLink("gamevault://start?gameid=42&autoinstall=false"),
    ).toEqual({
      kind: "start",
      gameId: 42,
      autoInstall: false,
    });
  });

  it("maps install and passes the requested version", () => {
    expect(
      parseDeepLink("gamevault://install?gameid=42&versionid=9"),
    ).toEqual({
      kind: "install",
      gameId: 42,
      versionId: 9,
    });
    expect(parseDeepLink("gamevault://install?gameid=42")).toEqual({
      kind: "install",
      gameId: 42,
      versionId: null,
    });
  });

  it("maps uninstall", () => {
    expect(parseDeepLink("gamevault://uninstall?gameid=42")).toEqual({
      kind: "uninstall",
      gameId: 42,
    });
  });

  it("maps a bare show command to focusing the window", () => {
    expect(parseDeepLink("gamevault://show")).toEqual({ kind: "focus" });
    expect(parseDeepLink("gamevault://show?minimized=true")).toEqual({
      kind: "focus",
    });
  });

  it("ignores the legacy jumplistcommand parameter", () => {
    // Tab switching from the taskbar jump list is handled natively, so the old
    // interop parameter no longer carries an action.
    expect(parseDeepLink("gamevault://show?jumplistcommand=1")).toEqual({
      kind: "focus",
    });
    expect(parseDeepLink("gamevault://show?jumplistcommand=15")).toEqual({
      kind: "focus",
    });
    expect(
      parseDeepLink("gamevault://show?gameid=42&jumplistcommand=1"),
    ).toEqual({
      kind: "show",
      route: "/library/42",
    });
  });

  it("maps query links (answered through the named pipe)", () => {
    expect(
      parseDeepLink("gamevault://query?query=Installed&gameid=42"),
    ).toEqual({
      kind: "query",
      query: "installed",
      gameId: 42,
    });
    expect(parseDeepLink("gamevault://query?query=getappversion")).toEqual({
      kind: "query",
      query: "getappversion",
      gameId: null,
    });
    expect(parseDeepLink("gamevault://query")).toBeNull();
  });

  it("falls back to the latest version when the requested one is malformed", () => {
    // A version that no longer exists on the server must not block the
    // download; install the newest version instead.
    expect(
      parseDeepLink("gamevault://install?gameid=42&versionid=abc"),
    ).toEqual({
      kind: "install",
      gameId: 42,
      versionId: null,
    });
  });

  it("accepts the path form and legacy scheme-less forms", () => {
    expect(parseDeepLink("gamevault:///show?gameid=42")).toEqual({
      kind: "show",
      route: "/library/42",
    });
    expect(parseDeepLink("gamevault:start?gameid=42")).toEqual({
      kind: "start",
      gameId: 42,
      autoInstall: true,
    });
    expect(parseDeepLink("gamevault://///show?gameid=42")).toEqual({
      kind: "show",
      route: "/library/42",
    });
  });

  it("accepts the legacy gameID parameter name", () => {
    expect(parseDeepLink("gamevault://start?gameID=7")).toEqual({
      kind: "start",
      gameId: 7,
      autoInstall: true,
    });
  });

  it("trims the id", () => {
    expect(parseDeepLink("gamevault://show?gameid=%2042%20")).toEqual({
      kind: "show",
      route: "/library/42",
    });
  });

  it.each([
    ["wrong scheme", "https://show?gameid=42"],
    ["unknown command", "gamevault://open?gameid=42"],
    ["missing command", "gamevault:?gameid=42"],
    ["start without id", "gamevault://start"],
    ["start with bad id", "gamevault://start?gameid=abc"],
    ["install without id", "gamevault://install"],
    ["uninstall without id", "gamevault://uninstall"],
    ["zero id", "gamevault://show?gameid=0"],
    ["negative id", "gamevault://show?gameid=-1"],
    ["fractional id", "gamevault://show?gameid=1.5"],
    ["non-numeric id", "gamevault://show?gameid=abc"],
    ["out-of-range id", "gamevault://show?gameid=99999999999999999999"],
    ["not a url", "definitely not a url"],
  ])("ignores %s", (_label, url) => {
    expect(parseDeepLink(url)).toBeNull();
  });
});

describe("isDeepLinkAction", () => {
  it.each([
    [{ kind: "focus" }, true],
    [{ kind: "show", route: "/library/1" }, true],
    [{ kind: "start", gameId: 1, autoInstall: true }, true],
    [{ kind: "start", gameId: 1 }, true],
    [{ kind: "install", gameId: 1, versionId: 9 }, true],
    [{ kind: "install", gameId: 1, versionId: null }, true],
    [{ kind: "uninstall", gameId: 1 }, true],
    [{ kind: "query", query: "installed", gameId: 1 }, true],
    [{ kind: "query", query: "getappversion", gameId: null }, true],
    [{ kind: "show", route: "//evil.example/library/1" }, false],
    [{ kind: "show", route: "library/1" }, false],
    [{ kind: "navigate", route: "/downloads" }, false],
    [{ kind: "quit" }, false],
    [{ kind: "start", gameId: 0 }, false],
    [{ kind: "start", gameId: 1.5 }, false],
    [{ kind: "start", gameId: "1" }, false],
    [{ kind: "install", gameId: 1, versionId: 0 }, false],
    [{ kind: "uninstall", gameId: -1 }, false],
    [{ kind: "query", query: "", gameId: 1 }, false],
    [{ kind: "query", query: "installed", gameId: 0 }, false],
    [{ kind: "nope" }, false],
    [{}, false],
    [null, false],
    ["gamevault://show?gameid=1", false],
  ])("validates %o -> %s", (value, expected) => {
    expect(isDeepLinkAction(value)).toBe(expected);
  });
});
