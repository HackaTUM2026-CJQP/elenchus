/**
 * Follows the system's light or dark mode by toggling the `dark` class that
 * `assets/globals.css` keys its dark theme on. For extension pages (popup,
 * welcome page); returns a function that stops following.
 */
export function followSystemTheme(
  root: HTMLElement = document.documentElement,
): () => void {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => root.classList.toggle("dark", query.matches);
  apply();
  query.addEventListener("change", apply);
  return () => query.removeEventListener("change", apply);
}
