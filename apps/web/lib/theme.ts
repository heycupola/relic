const storageKey = "relic-theme";
const mediaQuery = "(prefers-color-scheme: dark)";

// Set the class before first paint, even if the visitor blocks local storage.
export const themeScript = `(() => {
  let dark = matchMedia("${mediaQuery}").matches;
  try {
    const saved = localStorage.getItem("${storageKey}");
    if (saved === "dark" || saved === "light") dark = saved === "dark";
  } catch {}
  document.documentElement.classList.toggle("dark", dark);
})();`;

export function toggleTheme() {
  const dark = document.documentElement.classList.toggle("dark");
  try {
    localStorage.setItem(storageKey, dark ? "dark" : "light");
  } catch {
    // The selection still applies for this visit.
  }
}

export function watchTheme() {
  const system = window.matchMedia(mediaQuery);
  const sync = () => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(storageKey);
    } catch {
      // Keep following the system when storage isn't available.
    }
    document.documentElement.classList.toggle("dark", saved ? saved === "dark" : system.matches);
  };
  const syncStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) sync();
  };
  system.addEventListener("change", sync);
  window.addEventListener("storage", syncStorage);
  return () => {
    system.removeEventListener("change", sync);
    window.removeEventListener("storage", syncStorage);
  };
}
