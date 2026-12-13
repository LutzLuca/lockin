const themeKey = "lockin.theme";

export function restoreTheme() {
  try {
    if (window.localStorage.getItem(themeKey) === "light") {
      document.documentElement.classList.replace("dark", "light");
    }
  } catch {
    // The renderer can still start with its default theme if storage is unavailable.
  }
}

export function setLightTheme(light: boolean) {
  const theme = light ? "light" : "dark";
  document.documentElement.classList.replace(light ? "dark" : "light", theme);
  try {
    window.localStorage.setItem(themeKey, theme);
  } catch {
    // Keep the selection for the current session.
  }
}
