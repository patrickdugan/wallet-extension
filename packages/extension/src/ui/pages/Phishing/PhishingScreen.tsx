import { useMemo } from 'react';

import { useI18n } from '@/ui/hooks/useI18n';

import { WALLET_NAME } from '@/shared/constant';
import './PhishingScreen.css';

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;

function normalizeHostname(raw: string): string {
  return raw.trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

/**
 * Resolve a safe destination URL for the "proceed anyway" button.
 * Only permits http(s) URLs whose hostname matches (or is a subdomain of) the displayed hostname,
 * preventing open redirects or navigation to extension/javascript URLs via the `href` query param.
 */
export function resolveSafeProceedUrl(rawHostname: string | null, rawHref: string | null): string | null {
  if (!rawHostname) return null;
  const cleanHost = normalizeHostname(rawHostname);
  if (!cleanHost || cleanHost.length > 253 || !HOSTNAME_RE.test(cleanHost)) {
    return null;
  }

  if (rawHref) {
    try {
      const parsed = new URL(rawHref);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const parsedHost = normalizeHostname(parsed.hostname);
        if (parsedHost === cleanHost || parsedHost.endsWith(`.${cleanHost}`)) {
          return parsed.href;
        }
      }
    } catch {
      // Fall back to reconstructed HTTPS URL for the validated hostname
    }
  }

  return `https://${cleanHost}`;
}

function readQueryParams(): URLSearchParams {
  if (window.location.search) {
    return new URLSearchParams(window.location.search);
  }
  const hashQueryIdx = window.location.hash.indexOf('?');
  if (hashQueryIdx !== -1) {
    return new URLSearchParams(window.location.hash.slice(hashQueryIdx + 1));
  }
  return new URLSearchParams();
}

const PhishingScreen = () => {
  const { hostname, safeProceedUrl } = useMemo(() => {
    const searchParams = readQueryParams();
    const rawHostname = searchParams.get('hostname');
    const rawHref = searchParams.get('href');
    const cleanHost = rawHostname && HOSTNAME_RE.test(normalizeHostname(rawHostname)) ? normalizeHostname(rawHostname) : '';
    return {
      hostname: cleanHost,
      safeProceedUrl: resolveSafeProceedUrl(rawHostname, rawHref)
    };
  }, []);
  const { t } = useI18n();

  const handleProceed = async () => {
    if (!hostname || !safeProceedUrl) {
      return;
    }
    // Send message to background to proceed (session bypass)
    await chrome.runtime.sendMessage({
      type: 'SKIP_PHISHING_PROTECTION',
      hostname
    });

    window.location.href = safeProceedUrl;
  };

  return (
    <div className="phishing-container">
      <div className="phishing-content">
        {/* Logo & Warning */}
        <div className="phishing-header">
          <img src={chrome.runtime.getURL('/images/logo/wallet-logo.png')} alt={WALLET_NAME} className="rounded phishing-logo" />
          <div className="phishing-divider" />
          <div className="phishing-warning-icon">
            <svg viewBox="0 0 24 24" fill="none">
              <path
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{t('security_warning')}</span>
          </div>
        </div>

        {/* Title & Domain */}
        <div className="phishing-title-section">
          <h1>{t('danger_potential_phishing_website_detected')}</h1>
          <p className="phishing-domain">{hostname}</p>
        </div>

        {/* Warning Message */}
        <div className="phishing-warning-box">
          <p>{t('this_website_has_been_identified_as_malicious_and_may')}</p>
          <ul>
            <li>{t('steal_your_private_keys_or_seed_phrases')}</li>
            <li>{t('trick_you_into_signing_malicious_transactions')}</li>
            <li>{t('collect_your_personal_information')}</li>
          </ul>
        </div>

        {/* Actions */}
        <div className="phishing-actions">
          <a
            href="https://github.com/OPCAT-Labs/wallet-extension/issues/new"
            target="_blank"
            rel="noopener noreferrer"
            className="phishing-report-link">
            {t('think_this_is_a_false_positive_click_here_to_report_an_issue')}
          </a>
          <p className="phishing-proceed-text">
            {t('if_you_insist_on_continuing_proceed_at_your_own_risk')}
            <button onClick={handleProceed} className="phishing-proceed-button">
              {t('continue_to')} {hostname}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
};

export default PhishingScreen;
