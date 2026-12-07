import log from 'loglevel';

import phishingService from '@/background/service/phishing';
import { EVENTS, MANIFEST_VERSION } from '@/shared/constant';
import eventBus from '@/shared/eventBus';
import { Message } from '@/shared/utils';
import { openExtensionInTab } from '@/ui/features/browser/tabs';

import { phishingController, providerController, walletController } from './controller';
import {
  contactBookService,
  keyringService,
  openapiService,
  permissionService,
  preferenceService,
  sessionService,
  smallPayService
} from './service';
import { storage } from './webapi';
import { browserRuntimeGetURL, browserRuntimeId, browserRuntimeOnConnect, browserRuntimeOnInstalled } from './webapi/browser';

// Chrome SidePanel API type declarations
declare global {
  interface Chrome {
    sidePanel?: {
      setPanelBehavior: (options: { openPanelOnActionClick: boolean }) => Promise<void>;
    };
  }
}

log.setDefaultLevel('error');
if (process.env.NODE_ENV === 'development') {
  log.setLevel('debug');
}

const { PortMessage } = Message;

/**
 * Flag indicating if app store has been loaded
 */
let appStoreLoaded = false;

/**
 * Configure the side panel behavior based on user preference
 */
async function configureSidePanelBehavior() {
  // Use type assertion to access the sidePanel API
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chromeWithSidePanel = chrome as any;

  if (!chromeWithSidePanel.sidePanel) {
    return; // Skip if sidePanel API is not available
  }

  const openInSidePanel = preferenceService.getOpenInSidePanel();

  if (openInSidePanel) {
    // If user previously used side panel, associate action click with side panel opening
    try {
      await chromeWithSidePanel.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    } catch (error) {
      log.error('[Background] Failed to set side panel behavior:', error);
    }
  } else {
    // User prefers popup mode - don't associate action with side panel
    try {
      await chromeWithSidePanel.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
    } catch (error) {
      log.error('[Background] Failed to set side panel behavior:', error);
    }
  }
}

/**
 * Restore application state from storage
 */
async function restoreAppState() {
  const keyringState = await storage.get('keyringState');
  keyringService.loadStore(keyringState);
  keyringService.store.subscribe((value) => storage.set('keyringState', value));

  await preferenceService.init();
  await openapiService.init();
  await permissionService.init();
  await contactBookService.init();
  await smallPayService.init();

  // Configure side panel behavior after preferences are loaded
  await configureSidePanelBehavior();

  // Initialize phishing service early to ensure protection is active
  try {
    phishingService.ensureUpToDate();
  } catch (error) {
    log.error('[Background] Failed to initialize phishing service:', error);
    // Continue initialization even if phishing service fails
  }

  appStoreLoaded = true;
}

// Start app state restoration
restoreAppState();

// Initialize phishing protection features
phishingController.init();

// Set up auto-lock alarm listener for MV3 compatibility
// This must be done at top level to ensure the listener is registered even after service worker restart
walletController.setupAutoLockAlarmListener();

const BLOCKED_DISPATCH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isCallableMethod(target: any, method: unknown): method is string {
  if (typeof method !== 'string' || BLOCKED_DISPATCH_KEYS.has(method)) {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(Object.prototype, method)) {
    return false;
  }
  return typeof target?.[method] === 'function';
}

function isTrustedExtensionPageSender(sender?: chrome.runtime.MessageSender): boolean {
  if (!sender || sender.id !== browserRuntimeId()) {
    return false;
  }
  const extensionOriginPrefix = browserRuntimeGetURL('');
  if (typeof sender.url !== 'string' || !sender.url.startsWith(extensionOriginPrefix)) {
    return false;
  }
  // If hosted in a tab, require the tab itself to be an extension page as well.
  if (sender.tab?.url && !sender.tab.url.startsWith(extensionOriginPrefix)) {
    return false;
  }
  return true;
}

function getTrustedPageOrigin(sender?: chrome.runtime.MessageSender): string | null {
  // Reject subframes: the provider is only injected into top-level frames.
  if (sender?.frameId !== undefined && sender.frameId !== 0) {
    return null;
  }
  const rawUrl = sender?.url || sender?.tab?.url;
  if (!rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

const INTERNAL_STAYALIVE_PORT = 'CT_Internal_port_alive';

// for page provider
browserRuntimeOnConnect((port) => {
  if (port.name === INTERNAL_STAYALIVE_PORT) {
    return;
  }

  if (port.name === 'popup' || port.name === 'notification' || port.name === 'tab' || port.name === 'sidepanel') {
    // The wallet-controller channel is for the extension's own pages only.
    if (!isTrustedExtensionPageSender(port.sender)) {
      log.warn('rejected wallet-controller port from', port.sender?.id, port.sender?.url);
      port.disconnect();
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pm = new PortMessage(port as any);
    pm.listen((data) => {
      if (data?.type) {
        const params = Array.isArray(data.params) ? data.params : [];
        switch (data.type) {
          case 'broadcast':
            eventBus.emit(data.method, data.params);
            break;
          case 'openapi':
            if (isCallableMethod(walletController.openapi, data.method)) {
              try {
                return walletController.openapi[data.method](...params);
              } catch (error) {
                log.error('openapi error:', error);
                throw error;
              }
            }
            break;
          case 'controller':
          default:
            if (isCallableMethod(walletController, data.method)) {
              try {
                return walletController[data.method](...params);
              } catch (error) {
                log.error('controller error:', error);
                throw error;
              }
            }
        }
      }
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const boardcastCallback = (data: any) => {
      pm.request({
        type: 'broadcast',
        method: data.method,
        params: data.params
      });
    };

    if (port.name === 'popup') {
      preferenceService.setPopupOpen(true);

      port.onDisconnect.addListener(() => {
        preferenceService.setPopupOpen(false);
      });
    }

    eventBus.addEventListener(EVENTS.broadcastToUI, boardcastCallback);
    port.onDisconnect.addListener(() => {
      eventBus.removeEventListener(EVENTS.broadcastToUI, boardcastCallback);
    });

    return;
  }

  const sessionId = port.sender?.tab?.id;
  const trustedOrigin = getTrustedPageOrigin(port.sender);
  if (sessionId === undefined || !trustedOrigin) {
    log.warn('rejected page-provider port from', port.sender?.id, port.sender?.url);
    port.disconnect();
    return;
  }

  // Always create a fresh per-port session bound to the browser-verified origin so a same-tab
  // navigation cannot inherit a previous origin's session or skip origin updates via tabCheckin.
  const session = sessionService.createSession(sessionId, {
    origin: trustedOrigin,
    name: '',
    icon: ''
  });

  const pm = new PortMessage(port);
  // for background push to respective page
  session.pushMessage = (event, data) => {
    pm.send('message', { event, data });
  };

  pm.listen(async (data) => {
    if (!appStoreLoaded) {
      // Return a pending state if app is not loaded yet
      return { error: 'App is initializing, please try again shortly' };
    }

    const req = { data, session, port };
    return providerController(req);
  });

  port.onDisconnect.addListener(() => {
    // Only remove the tab's session entry if it still refers to this disconnected port's session.
    sessionService.deleteSession(sessionId, session);
  });
});

/**
 * Handle extension installation event
 */
const addAppInstalledEvent = () => {
  if (appStoreLoaded) {
    openExtensionInTab('index.html', {});
    return;
  }
  setTimeout(() => {
    addAppInstalledEvent();
  }, 1000);
};

browserRuntimeOnInstalled((details) => {
  if (details.reason === 'install') {
    addAppInstalledEvent();
  }
});

// MV3 keep-alive code
if (MANIFEST_VERSION === 'mv3') {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let alivePort: any = null;

  setInterval(() => {
    if (alivePort == null) {
      alivePort = chrome.runtime.connect({ name: INTERNAL_STAYALIVE_PORT });
      alivePort.onDisconnect.addListener(() => {
        if (chrome.runtime.lastError) {
          // console.error('Keep-alive port disconnected:', chrome.runtime.lastError);
        }
        alivePort = null;
      });
    }

    if (alivePort) {
      alivePort.postMessage({ content: 'keep alive' });
    }
  }, 5000);
}
