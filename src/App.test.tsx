import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import themeScript from "../public/theme.js?raw";
import { App } from "./App";
import { AppShell } from "./components/AppShell";
import { createProgressStore, PROGRESS_KEY_PREFIX } from "./lib/storage";

describe("Math Bites static PWA shell", () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
    window.localStorage.clear();
    window.appTheme = {
      choices: [
        { value: "system", label: "System" },
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ],
      get: () => "system",
      set: () => {},
    };
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders Quick Play Home directly with the curated puzzle catalog and switches themes", () => {
    const setTheme = vi.fn();
    window.appTheme = {
      choices: [
        { value: "system", label: "System" },
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ],
      get: () => "system",
      set: setTheme,
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
    flush();

    expect(host.querySelector("h1")?.textContent).toBe("Quick Math Break");
    expect(host.textContent).toMatch(/Play Next Puzzle \(\d+ ready\)/);
    expect(host.textContent).not.toContain("Sign out");

    const themeSelect = host.querySelector('select[aria-label="Color theme"]') as HTMLSelectElement;
    themeSelect.value = "dark";
    themeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    flush();
    expect(setTheme).toHaveBeenCalledWith("dark");
  });

  it("refreshes home overview when another tab writes progress to localStorage", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <App />, host);
    flush();

    expect(host.textContent).toContain("0 solved");

    const key = `${PROGRESS_KEY_PREFIX}external-tab-puzzle`;
    window.localStorage.setItem(
      key,
      JSON.stringify({
        v: 1,
        rev: 1,
        status: "solved",
        stateData: {},
        hintsUsed: 0,
        checksUsed: 0,
        solvedOn: "2026-03-08",
        completedAt: "2026-03-08T12:00:00Z",
        updatedAt: "2026-03-08T12:00:00Z",
      }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key }));
    flush();

    expect(host.textContent).toContain("1 solved");
  });

  it("shows a non-blocking warning banner when browser storage is unavailable", () => {
    const throwingStorage = {
      get length(): number {
        throw new Error("SecurityError");
      },
      key: () => {
        throw new Error("SecurityError");
      },
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    const store = createProgressStore(throwingStorage);

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    expect(host.textContent).toContain("Browser storage is unavailable");
  });

  it("blocks WebKit pinch-zoom gesture events on coarse-pointer devices and cleans up on unmount", () => {
    let coarse = true;
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query === "(pointer: coarse)" ? coarse : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })),
    });

    try {
      const host = document.createElement("div");
      document.body.appendChild(host);
      dispose = render(() => <App />, host);
      flush();

      const startCoarse = new Event("gesturestart", { cancelable: true });
      const changeCoarse = new Event("gesturechange", { cancelable: true });
      document.dispatchEvent(startCoarse);
      document.dispatchEvent(changeCoarse);
      expect(startCoarse.defaultPrevented).toBe(true);
      expect(changeCoarse.defaultPrevented).toBe(true);

      coarse = false;
      const startFine = new Event("gesturestart", { cancelable: true });
      document.dispatchEvent(startFine);
      expect(startFine.defaultPrevented).toBe(false);

      coarse = true;
      dispose();
      dispose = undefined;
      host.remove();

      const startAfterUnmount = new Event("gesturestart", { cancelable: true });
      document.dispatchEvent(startAfterUnmount);
      expect(startAfterUnmount.defaultPrevented).toBe(false);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("syncs theme-color meta tags in theme.js when switching between system, light, and dark", () => {
    const originalAppTheme = window.appTheme;
    const lightMeta = document.createElement("meta");
    lightMeta.name = "theme-color";
    lightMeta.content = "#ffffff";
    lightMeta.media = "(prefers-color-scheme: light)";
    lightMeta.dataset.themeColor = "light";

    const darkMeta = document.createElement("meta");
    darkMeta.name = "theme-color";
    darkMeta.content = "#161d17";
    darkMeta.media = "(prefers-color-scheme: dark)";
    darkMeta.dataset.themeColor = "dark";

    document.head.append(lightMeta, darkMeta);
    try {
      localStorage.setItem("mathBites.theme", "dark");
      new Function(themeScript)();

      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(lightMeta.getAttribute("media")).toBe("not all");
      expect(darkMeta.getAttribute("media")).toBe("all");

      window.appTheme?.set("light");
      expect(lightMeta.getAttribute("media")).toBe("all");
      expect(darkMeta.getAttribute("media")).toBe("not all");

      window.appTheme?.set("system");
      expect(lightMeta.getAttribute("media")).toBe("(prefers-color-scheme: light)");
      expect(darkMeta.getAttribute("media")).toBe("(prefers-color-scheme: dark)");
    } finally {
      localStorage.removeItem("mathBites.theme");
      lightMeta.remove();
      darkMeta.remove();
      window.appTheme = originalAppTheme;
    }
  });
});
