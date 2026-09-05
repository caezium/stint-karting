/** Browser storage can be unavailable; it must not prevent opening a project. */
export function preference(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function savePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* This session still works without persistence. */ }
}
