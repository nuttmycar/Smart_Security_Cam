export const THEME_STORAGE_KEY = 'ssc_theme_choice';

const VALID_CHOICES = new Set(['dark', 'light', 'auto']);

function getSystemTheme() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getStoredThemeChoice() {
  if (typeof window === 'undefined') return 'dark';
  const raw = localStorage.getItem(THEME_STORAGE_KEY) || 'dark';
  return VALID_CHOICES.has(raw) ? raw : 'dark';
}

export function resolveTheme(choice) {
  if (choice === 'auto') return getSystemTheme();
  return choice === 'light' ? 'light' : 'dark';
}

export function applyTheme(choice) {
  if (typeof document === 'undefined') return;
  const safeChoice = VALID_CHOICES.has(choice) ? choice : 'dark';
  const resolved = resolveTheme(safeChoice);
  const root = document.documentElement;
  root.setAttribute('data-theme-choice', safeChoice);
  root.setAttribute('data-theme', resolved);
  root.style.colorScheme = resolved;
}

export function setThemeChoice(choice) {
  const safeChoice = VALID_CHOICES.has(choice) ? choice : 'dark';
  if (typeof window !== 'undefined') {
    localStorage.setItem(THEME_STORAGE_KEY, safeChoice);
  }
  applyTheme(safeChoice);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ssc:theme-changed', { detail: { choice: safeChoice } }));
  }
}

export function initTheme() {
  const choice = getStoredThemeChoice();
  applyTheme(choice);

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemThemeChange = () => {
      if (getStoredThemeChoice() === 'auto') {
        applyTheme('auto');
      }
    };

    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onSystemThemeChange);
    } else if (typeof media.addListener === 'function') {
      media.addListener(onSystemThemeChange);
    }
  }
}
