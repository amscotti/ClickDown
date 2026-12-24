import alpineJs from '../../node_modules/@alpinejs/csp/dist/cdn.min.js' with { type: 'file' };
import picoCss from '../../node_modules/@picocss/pico/css/pico.min.css' with { type: 'file' };
import htmxJs from '../../node_modules/htmx.org/dist/htmx.min.js' with { type: 'file' };
import htmxWsJs from '../../node_modules/htmx-ext-ws/dist/ws.min.js' with { type: 'file' };
import customCss from '../../public/css/custom.css' with { type: 'file' };
import faviconSvg from '../../public/favicon.svg' with { type: 'file' };
import appJs from '../../public/js/app.js' with { type: 'file' };
import boardJs from '../../public/js/board.js' with { type: 'file' };
import formsJs from '../../public/js/forms.js' with { type: 'file' };
import themeJs from '../../public/js/theme.js' with { type: 'file' };

const asPath = (value: unknown): string => value as string;

export const EMBEDDED_VENDOR_ASSETS: Record<string, { path: string; type: string }> = {
  '/vendor/pico.min.css': { path: asPath(picoCss), type: 'text/css; charset=utf-8' },
  '/vendor/htmx.min.js': { path: asPath(htmxJs), type: 'application/javascript; charset=utf-8' },
  '/vendor/htmx-ws.min.js': {
    path: asPath(htmxWsJs),
    type: 'application/javascript; charset=utf-8',
  },
  '/vendor/alpine.min.js': {
    path: asPath(alpineJs),
    type: 'application/javascript; charset=utf-8',
  },
};

export const EMBEDDED_PUBLIC_ASSETS: Record<string, { path: string; type: string }> = {
  '/css/custom.css': { path: asPath(customCss), type: 'text/css; charset=utf-8' },
  '/js/app.js': { path: asPath(appJs), type: 'application/javascript; charset=utf-8' },
  '/js/board.js': { path: asPath(boardJs), type: 'application/javascript; charset=utf-8' },
  '/js/forms.js': { path: asPath(formsJs), type: 'application/javascript; charset=utf-8' },
  '/js/theme.js': { path: asPath(themeJs), type: 'application/javascript; charset=utf-8' },
  '/favicon.svg': { path: asPath(faviconSvg), type: 'image/svg+xml' },
};
