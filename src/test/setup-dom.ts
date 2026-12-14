// Global Vitest setup (vite.config.ts `test.setupFiles`). Runs for every test
// file, including the pure "node" ones, so keep it environment-agnostic.
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

// jsdom has no layout, so scrollIntoView is absent. The find bar calls it on
// the active match; there is nothing to assert about scrolling in jsdom.
if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
  Element.prototype.scrollIntoView = function scrollIntoView() {};
}

// jsdom has no matchMedia. preferences.ts reads it at construction time, so
// every test that imports the store (directly or through a component) needs
// one. A test that cares about the result overrides it itself.
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// jsdom implements the <dialog> element but not its modal methods. The app
// calls showModal()/close() in an effect; the state assertions in these
// tests only need the `open` attribute to follow.
if (typeof HTMLDialogElement !== "undefined") {
  const prototype = HTMLDialogElement.prototype as HTMLDialogElement & {
    showModal?: () => void;
  };
  if (typeof prototype.showModal !== "function") {
    prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (typeof prototype.close !== "function") {
    prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
}
