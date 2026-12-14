// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ConfirmDiscardModal, confirmDiscardChanges } from "./ConfirmDiscardModal";

describe("ConfirmDiscardModal", () => {
  it("resolves 'save' when Save is chosen", async () => {
    const user = userEvent.setup();
    const choice = confirmDiscardChanges();
    render(<ConfirmDiscardModal />);
    await user.click(screen.getByText("Save"));
    await expect(choice).resolves.toBe("save");
  });

  it("resolves 'dontSave' when Don't Save is chosen", async () => {
    const user = userEvent.setup();
    const choice = confirmDiscardChanges();
    render(<ConfirmDiscardModal />);
    await user.click(screen.getByText("Don't Save"));
    await expect(choice).resolves.toBe("dontSave");
  });

  it("resolves 'cancel' when Cancel is chosen", async () => {
    const user = userEvent.setup();
    const choice = confirmDiscardChanges();
    render(<ConfirmDiscardModal />);
    await user.click(screen.getByText("Cancel"));
    await expect(choice).resolves.toBe("cancel");
  });

  it("resolves 'cancel' on Escape", async () => {
    const choice = confirmDiscardChanges();
    const { container } = render(<ConfirmDiscardModal />);
    fireEvent(container.querySelector("dialog")!, new Event("cancel"));
    await expect(choice).resolves.toBe("cancel");
  });

  it("resolves each prompt independently rather than reusing the previous choice", async () => {
    const user = userEvent.setup();
    const first = confirmDiscardChanges();
    render(<ConfirmDiscardModal />);
    await user.click(screen.getByText("Cancel"));
    await expect(first).resolves.toBe("cancel");

    const second = confirmDiscardChanges();
    await user.click(await screen.findByText("Save"));
    await expect(second).resolves.toBe("save");
  });
});
