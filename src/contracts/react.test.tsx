// @vitest-environment jsdom
// Dependency-contract test (spec 012) for react/react-dom and the
// useSyncExternalStore pattern store.ts and preferences.ts rely on.
import { useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("react surface", () => {
  it("exposes react-dom's client entry point", () => {
    expect(typeof createRoot).toBe("function");
  });

  it("renders a component and updates it", async () => {
    function Counter() {
      const [count, setCount] = useState(0);
      return <button onClick={() => setCount(count + 1)}>{count}</button>;
    }
    render(<Counter />);
    expect(screen.getByText("0")).toBeInTheDocument();

    await act(async () => screen.getByRole("button").click());
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("re-renders on a snapshot change and not on an equal snapshot", () => {
    let snapshot = 0;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => snapshot;

    let renders = 0;
    function Probe() {
      const value = useSyncExternalStore(subscribe, getSnapshot);
      renders++;
      return <span>{value}</span>;
    }
    render(<Probe />);
    expect(renders).toBe(1);

    // Notifying without changing the snapshot must not re-render.
    act(() => listeners.forEach((listener) => listener()));
    expect(renders).toBe(1);

    // A changed snapshot does.
    snapshot = 1;
    act(() => listeners.forEach((listener) => listener()));
    expect(renders).toBe(2);
    expect(screen.getByText("1")).toBeInTheDocument();
  });
});
