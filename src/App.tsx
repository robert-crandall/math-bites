import { onSettled } from "solid-js";
import { AppShell } from "./components/AppShell";

export function App() {
  onSettled(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    // iOS Safari/PWA ignores user-scalable=no for manual pinch-zoom; blocking
    // WebKit gesture events on coarse-pointer devices locks native app scale
    // without affecting macOS trackpad zoom.
    const preventPinchZoom = (e: Event) => {
      if (window.matchMedia("(pointer: coarse)").matches) {
        e.preventDefault();
      }
    };
    document.addEventListener("gesturestart", preventPinchZoom, { passive: false });
    document.addEventListener("gesturechange", preventPinchZoom, { passive: false });
    return () => {
      document.removeEventListener("gesturestart", preventPinchZoom);
      document.removeEventListener("gesturechange", preventPinchZoom);
    };
  });

  return <AppShell />;
}
