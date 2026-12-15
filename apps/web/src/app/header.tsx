import { createEffect, createSignal, onCleanup } from "solid-js";
import { Button } from "../ui/controls.tsx";
import type { ThemePreference } from "./workspace-schema.ts";

const themeKey = "klasownia-theme";

/** Read the device override; unavailable storage falls back to the system preference. */
function readTheme(): ThemePreference | null {
  try {
    const value = localStorage.getItem(themeKey);
    return value === "dark" || value === "light" ? value : null;
  } catch {
    return null;
  }
}

/** Draw the Klasownia board logo. */
function BrandMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect
        x="3"
        y="3"
        width="18"
        height="14"
        rx="2"
        fill="var(--kl-action)"
        stroke="currentColor"
        stroke-width="1.8"
      />
      <path d="M3 20h11" fill="none" stroke="currentColor" stroke-width="1.8" />
      <rect x="16.5" y="19" width="4.5" height="2" rx="1" fill="currentColor" />
    </svg>
  );
}

/** Keep the document theme in sync with this browser's saved preference. */
function ThemeToggle() {
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const [systemDark, setSystemDark] = createSignal(system.matches);
  const [override, setOverride] = createSignal(readTheme());
  const dark = () => (override() ? override() === "dark" : systemDark());
  const label = () => (dark() ? "Włącz jasny motyw" : "Włącz ciemny motyw");

  createEffect(override, (value) => {
    if (value) document.documentElement.dataset.theme = value;
    else delete document.documentElement.dataset.theme;
  });

  /** Refresh the toggle when the device theme changes. @param event New appearance. */
  function onSystemChange(event: MediaQueryListEvent) {
    setSystemDark(event.matches);
  }

  /** Follow changes to the device preference in other tabs. */
  function onStorage(event: StorageEvent) {
    if (event.key === themeKey || event.key === null) setOverride(readTheme());
  }

  /** Apply the selected theme immediately and save it locally. */
  function toggle() {
    const value = dark() ? "light" : "dark";
    setOverride(value);
    try {
      localStorage.setItem(themeKey, value);
    } catch {
      /* Keep the selection for this page when browser storage is unavailable. */
    }
  }

  system.addEventListener("change", onSystemChange);
  window.addEventListener("storage", onStorage);
  onCleanup(() => {
    system.removeEventListener("change", onSystemChange);
    window.removeEventListener("storage", onStorage);
  });

  return (
    <Button
      variant="icon"
      class="theme-toggle"
      data-testid="theme-toggle"
      aria-label={label()}
      title={label()}
      onClick={toggle}
    >
      <svg
        class="icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.65"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        {dark() ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
          </>
        ) : (
          <path d="M20.8 15A9 9 0 0 1 9 3.2 9 9 0 1 0 20.8 15Z" />
        )}
      </svg>
    </Button>
  );
}

/** Render the app navigation and theme control. */
export function Header() {
  return (
    <header class="top">
      <div class="shell">
        <a class="brand kl-focus" href="#/" aria-label="Klasownia">
          <BrandMark />
          <span>Klasownia</span>
        </a>
        <nav aria-label="Nawigacja">
          <a class="kl-button home-link" data-testid="home-link" data-nav="home" href="#/">
            Narzędzia
          </a>
          <a class="kl-button" data-nav="klasy" data-testid="classes-link" href="#/klasy">
            Moje klasy
          </a>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
