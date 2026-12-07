import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';

import {
  FALLBACK_LOCALE,
  getSupportedLocales,
  initI18n,
  LOCALE_NAMES,
  t as translate
} from '@/shared/modules/i18n';
import { I18nContext } from '@/ui/app/contexts/I18nContext';
import PhishingScreen from '@/ui/pages/Phishing/PhishingScreen';

// Defense in depth alongside CSP `frame-ancestors 'none'`: refuse to render when framed.
if (window.self !== window.top) {
  throw new Error('Phishing warning page cannot be embedded in a frame');
}

// Standalone unprivileged provider: no wallet-controller PortMessage connection is opened here.
function PhishingApp() {
  const [ready, setReady] = useState(false);
  const [locale, setLocale] = useState(FALLBACK_LOCALE);

  useEffect(() => {
    const saved = localStorage.getItem('i18nextLng');
    const targetLocale = saved && getSupportedLocales().includes(saved) ? saved : FALLBACK_LOCALE;
    initI18n(targetLocale)
      .then(() => setLocale(targetLocale))
      .catch(() => setLocale(FALLBACK_LOCALE))
      .finally(() => setReady(true));
  }, []);

  if (!ready) {
    return null;
  }

  return (
    <I18nContext.Provider
      value={{
        t: (key, substitutions) => {
          try {
            return translate(key, substitutions);
          } catch {
            return key;
          }
        },
        locale,
        supportedLocales: getSupportedLocales(),
        localeNames: LOCALE_NAMES,
        // eslint-disable-next-line @typescript-eslint/no-empty-function
        changeLocale: async () => {}
      }}>
      <PhishingScreen />
    </I18nContext.Provider>
  );
}

const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);
root.render(<PhishingApp />);
