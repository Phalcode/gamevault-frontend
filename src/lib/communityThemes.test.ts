// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMMUNITY_THEMES_INDEX_URL,
  COMMUNITY_THEMES_TEMPLATE_URL,
  fetchCommunityThemeTemplate,
  loadCommunityThemes,
} from "./communityThemes";

const THEME = `name = "Ocean"
author = "Tester"
mode = "dark"
[colors]
background = "#001122"
surface = "#112233"
text = "#ffffff"
muted = "#aabbcc"
accent = "#3366ff"
border = "#223344"
`;

function response(body: string, status = 200): Response {
  return new Response(body, { status });
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("community themes", () => {
  it("loads the index and downloads the listed themes", async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === COMMUNITY_THEMES_INDEX_URL) {
        return response(
          JSON.stringify({
            version: 1,
            themes: ["ocean.gvtheme", "../evil.gvtheme"],
          }),
        );
      }
      if (url.endsWith("/ocean.gvtheme")) return response(THEME);
      return response("not found", 404);
    });

    const themes = await loadCommunityThemes();
    expect(themes).toHaveLength(1);
    expect(themes[0].file).toBe("ocean.gvtheme");
    expect(themes[0].name).toBe("Ocean");
    expect(themes[0].text).toContain("background");
  });

  it("rejects an unsupported index format", async () => {
    vi.mocked(fetch).mockResolvedValue(
      response(JSON.stringify({ version: 2, themes: [] })),
    );
    await expect(loadCommunityThemes()).rejects.toThrow(/unsupported format/i);
  });

  it("throws when none of the listed themes are valid", async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === COMMUNITY_THEMES_INDEX_URL) {
        return response(
          JSON.stringify({ version: 1, themes: ["broken.gvtheme"] }),
        );
      }
      return response('name = "Broken"');
    });
    await expect(loadCommunityThemes()).rejects.toThrow(/No community themes/i);
  });

  it("fetches and validates the template", async () => {
    vi.mocked(fetch).mockResolvedValue(response(THEME));
    await expect(fetchCommunityThemeTemplate()).resolves.toContain(
      'name = "Ocean"',
    );
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(
      COMMUNITY_THEMES_TEMPLATE_URL,
    );
  });

  it("rejects an invalid template", async () => {
    vi.mocked(fetch).mockResolvedValue(response('name = "Broken"'));
    await expect(fetchCommunityThemeTemplate()).rejects.toThrow(/template/i);
  });
});
