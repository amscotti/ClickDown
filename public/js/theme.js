// Apply persisted theme (or OS preference) before first paint to prevent dark-mode FOUC.
(() => {
  try {
    const saved = localStorage.getItem('theme');
    const prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved === 'dark' || saved === 'light' ? saved : prefersDark ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
  } catch {
    // Ignore storage access errors.
  }
})();
