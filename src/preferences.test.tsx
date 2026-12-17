// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/window", async () => (await import("./test/tauri-mocks")).windowApi);
vi.mock("@tauri-apps/api/core", async () => (await import("./test/tauri-mocks")).core);

// jsdom has no matchMedia; preferences.ts reads it at construction time.
function installMatchMedia(matches = false) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => false),
  }));
}

beforeEach(async () => {
  localStorage.clear();
  installMatchMedia(false);
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.accent;
  vi.resetModules();
  // Seed through the mocked modules themselves, not via tauri-mocks' reset
  // helper: resetModules() means the handle the factory imports and the one
  // this test gets can differ, while the mocked module is always the same
  // registry entry preferences.ts binds to.
  const core = await import("@tauri-apps/api/core");
  vi.mocked(core.isTauri).mockReturnValue(true);
  vi.mocked(core.invoke).mockResolvedValue(undefined);
});

// preferences.ts is a module-level singleton, so each test needs a fresh
// import — and the native-window double has to come out of that same fresh
// registry, hence reading it back through the mocked API rather than the
// tauri-mocks module.
async function loadPreferences() {
  const prefs = await import("./preferences");
  const windowApi = await import("@tauri-apps/api/window");
  const core = await import("@tauri-apps/api/core");
  const tauriWindow = windowApi.getCurrentWindow() as unknown as { setTheme: ReturnType<typeof vi.fn> };
  return { ...prefs, tauriWindow, core };
}

describe("preferences", () => {
  it("uses the defaults with nothing stored", async () => {
    await loadPreferences();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.accent).toBe("orange");
  });

  it("uses the defaults when the stored JSON is unparsable", async () => {
    localStorage.setItem("wordwright.preferences", "{not json");
    await loadPreferences();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.accent).toBe("orange");
  });

  it("falls back per key, not for the whole object", async () => {
    localStorage.setItem("wordwright.preferences", JSON.stringify({ themeMode: "neon", accent: "teal" }));
    const { usePreferences } = await loadPreferences();

    function Probe() {
      const prefs = usePreferences();
      return <span>{`${prefs.themeMode}:${prefs.accent}`}</span>;
    }
    render(<Probe />);

    // The invalid theme falls back to the default while the valid accent
    // survives, and the document reflects both.
    expect(screen.getByText("system:teal")).toBeInTheDocument();
    expect(document.documentElement.dataset.accent).toBe("teal");
  });

  it("persists a change and notifies subscribers", async () => {
    const user = userEvent.setup();
    const { usePreferences } = await loadPreferences();

    function Probe() {
      const prefs = usePreferences();
      return (
        <button type="button" onClick={() => prefs.setAccent("blue")}>
          {`${prefs.themeMode}:${prefs.accent}`}
        </button>
      );
    }
    render(<Probe />);

    await user.click(screen.getByRole("button"));

    expect(screen.getByRole("button")).toHaveTextContent("system:blue");
    expect(document.documentElement.dataset.accent).toBe("blue");
    expect(JSON.parse(localStorage.getItem("wordwright.preferences")!)).toMatchObject({ accent: "blue" });
  });

  it("maps the system theme through the media query", async () => {
    installMatchMedia(true);
    await loadPreferences();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("applies an explicit light theme to the native window chrome", async () => {
    // The OS stays dark; the app is switched to light. The title bar and
    // Windows menu bar are OS-drawn, so they need their own setTheme, and the
    // menu's dropdowns need the process-wide mode behind set_menu_theme.
    installMatchMedia(true);
    localStorage.setItem("wordwright.preferences", JSON.stringify({ themeMode: "light", accent: "orange" }));
    const { tauriWindow, core } = await loadPreferences();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(tauriWindow.setTheme).toHaveBeenCalledWith("light");
    expect(core.invoke).toHaveBeenCalledWith("set_menu_theme", { theme: "light" });
  });

  it("hands the native chrome back to the OS in system mode", async () => {
    const { tauriWindow, core } = await loadPreferences();
    // null is Tauri's "follow the system theme" value.
    expect(tauriWindow.setTheme).toHaveBeenCalledWith(null);
    expect(core.invoke).toHaveBeenCalledWith("set_menu_theme", { theme: null });
  });

  it("re-syncs the native theme when the user changes the mode", async () => {
    const user = userEvent.setup();
    const { usePreferences, tauriWindow, core } = await loadPreferences();

    function Probe() {
      const prefs = usePreferences();
      return (
        <button type="button" onClick={() => prefs.setThemeMode("dark")}>
          {prefs.themeMode}
        </button>
      );
    }
    render(<Probe />);

    await user.click(screen.getByRole("button"));

    expect(tauriWindow.setTheme).toHaveBeenLastCalledWith("dark");
    expect(core.invoke).toHaveBeenLastCalledWith("set_menu_theme", { theme: "dark" });
  });
});
