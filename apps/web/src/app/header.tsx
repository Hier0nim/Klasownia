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

/** School bell with ringing lines that follow the current theme. */
function BrandMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32">
      <g
        stroke="#29343b"
        stroke-linecap="round"
        stroke-linejoin="round"
        fill="none"
        stroke-width="2.25"
      >
        <g transform="rotate(13 16 16)">
          <circle cx="16" cy="5.5" r="3" fill="#fffdf3" />
          <circle cx="16" cy="24" r="5" fill="#fb9a79" />
          <path d="M4 24v-2C10 17 3 6 16 6s6 11 12 16v2Z" fill="#ffda59" />
          <path d="M11.5 14q0-3 3-4" stroke="#fffdf3" stroke-width="2.4" />
        </g>
        <path stroke="currentColor" d="m3 5 3 3m-4 4h3" />
      </g>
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
