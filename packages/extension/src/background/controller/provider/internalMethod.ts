import { keyringService, permissionService } from '@/background/service';

import wallet from '../wallet';

function sanitizeSessionIcon(icon: unknown): string {
  if (typeof icon !== 'string') return '';
  const trimmed = icon.trim();
  if (!trimmed || trimmed.length > 2048) return '';
  if (trimmed.startsWith('/')) {
    return trimmed;
  }
  if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

const tabCheckin = ({
  data: { params },
  session,
  port
}: {
  data: { params?: { name?: unknown; icon?: unknown } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  session: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  port?: any;
}) => {
  const { name, icon } = params || {};
  // Get the trusted origin from the port's sender frame URL (falling back to tab URL)
  const rawUrl = port?.sender?.url || port?.sender?.tab?.url;
  let trustedOrigin: string | null = null;
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        trustedOrigin = parsed.origin;
      }
    } catch {
      trustedOrigin = null;
    }
  }

  // If we can't verify the origin, reject the request
  if (!trustedOrigin) {
    throw new Error('Cannot verify request origin');
  }

  // Never allow tabCheckin to re-bind an existing session to a different origin
  if (session.origin && session.origin !== trustedOrigin) {
    throw new Error('Origin mismatch');
  }

  const safeName = typeof name === 'string' ? name.slice(0, 200) : '';
  const safeIcon = sanitizeSessionIcon(icon);

  // Use the verified trusted origin instead of trusting client-provided values
  session.setProp({ origin: trustedOrigin, name: safeName, icon: safeIcon });
};

const getProviderState = async (req) => {
  const {
    session: { origin }
  } = req;

  const isUnlocked = keyringService.memStore.getState().isUnlocked;
  const accounts: string[] = [];
  // Mirror getAccounts: an origin that has not been connected learns nothing about the wallet's
  // accounts. This method is dispatched before rpcFlow, so it has no other permission gate.
  if (isUnlocked && permissionService.hasPermission(origin)) {
    const currentAccount = await wallet.getCurrentAccount();
    if (currentAccount) {
      accounts.push(currentAccount.address);
    }
  }
  return {
    network: wallet.getLegacyNetworkName(),
    isUnlocked,
    accounts
  };
};

const keepAlive = () => {
  return 'ACK_KEEP_ALIVE_MESSAGE';
};

export default {
  tabCheckin,
  getProviderState,
  keepAlive
};
