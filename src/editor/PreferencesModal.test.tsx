// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { openPreferences, PreferencesModal } from "./PreferencesModal";

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.accent;
});

describe("PreferencesModal", () => {
  it("applies and persists a theme change immediately", async () => {
    const user = userEvent.setup();
    openPreferences();
    render(<PreferencesModal />);

    await user.click(screen.getByRole("radio", { name: "Dark" }));

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(JSON.parse(localStorage.getItem("wordwright.preferences")!)).toMatchObject({ themeMode: "dark" });
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
  });

  it("applies and persists an accent choice", async () => {
    const user = userEvent.setup();
    openPreferences();
    render(<PreferencesModal />);

    await user.click(screen.getByRole("radio", { name: "Teal" }));

    expect(document.documentElement.dataset.accent).toBe("teal");
    expect(JSON.parse(localStorage.getItem("wordwright.preferences")!)).toMatchObject({ accent: "teal" });
  });

  it("keeps changes when the dialog is dismissed with Done", async () => {
    const user = userEvent.setup();
    openPreferences();
    render(<PreferencesModal />);

    await user.click(screen.getByRole("radio", { name: "Light" }));
    await user.click(screen.getByText("Done"));

    // Preferences apply live; there is no cancel-to-revert path (the panel
    // has no Cancel button and Escape merely hides it).
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(JSON.parse(localStorage.getItem("wordwright.preferences")!)).toMatchObject({ themeMode: "light" });
  });
});
