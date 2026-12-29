// Is this the installed desktop app, and should the simple guided UI be shown?

/** The installed (Electron) app, as opposed to a browser. npm commands do not apply there. */
export function isInstalledApp(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return /\bElectron\//.test(ua);
}

const KEY = 'stargazer.simple';

/** `?simple` / `?full` in the URL, then the saved choice, then: simple in the installed app, full in a browser. */
export function chooseSimple(search: string, stored: string | null, installed: boolean): boolean {
  const q = new URLSearchParams(search);
  if (q.has('simple')) return true;
  if (q.has('full')) return false;
  if (stored === '1' || stored === '0') return stored === '1';
  return installed;
}

export function detectSimple(): boolean {
  let stored: string | null = null;
  try { stored = localStorage.getItem(KEY); } catch { /* storage unavailable */ }
  return chooseSimple(window.location.search, stored, isInstalledApp());
}

export function writeStoredSimple(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* ignore */ }
}
