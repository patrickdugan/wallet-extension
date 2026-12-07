/**
 * @jest-environment node
 */
import { ExtPsbt, PrivateKey, Script } from '@opcat-labs/scrypt-ts-opcat';
import { NetworkType } from '@opcat-labs/wallet-sdk/lib/network';

jest.mock('@/background/service', () => ({
  notificationService: { requestApproval: jest.fn() },
  permissionService: { hasSitePermission: jest.fn(), hasPermission: jest.fn() },
  sessionService: { broadcastEvent: jest.fn() }
}));

jest.mock('../wallet', () => ({
  __esModule: true,
  default: {
    getNetworkType: jest.fn(),
    getCurrentAccount: jest.fn(),
    isSmallPayOriginApproved: jest.fn(),
    approveSmallPayOrigin: jest.fn(),
    getSmallPaySingleLimit: jest.fn(),
    reserveSmallPayment: jest.fn(),
    settleSmallPayment: jest.fn(),
    releaseSmallPayment: jest.fn(),
    formatOptionsToSignInputs: jest.fn(),
    signPsbt: jest.fn(),
    pushTx: jest.fn(),
    getEnableSignData: jest.fn(),
    signData: jest.fn()
  }
}));

import { permissionService } from '@/background/service';
import { formatUserToSignInputs, selectAccountInputs } from '@/background/utils/toSignInputs';
import wallet from '../wallet';
import providerController from './controller';

const priv = PrivateKey.fromWIF('cUhsuuDEfD6uz5hoKgXA6oPF5MwJWanbRSMAJcEWYLfQc9Hz5ZwW');
const otherPriv = PrivateKey.fromWIF('cMahea7zqjxrtgAbB7LSGbcQUr1uX1ojuat9jZodMN87JcbXMTcA');
const walletAddress = priv.toAddress().toString();
const walletPubkey = priv.toPublicKey().toHex();
const walletScript = Script.fromAddress(priv.toAddress()).toHex();
const otherScript = Script.fromAddress(otherPriv.toAddress()).toHex();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockWallet = wallet as unknown as Record<string, jest.Mock>;
let mockEnableSignData = false;

function buildTestPsbt({
  inputs,
  outputs
}: {
  inputs: { script: string; satoshis: number; data?: string; sighashType?: number }[];
  outputs: { address: string; value: bigint; data?: Uint8Array }[];
}): string {
  const psbt = new ExtPsbt({ network: 'opcat-testnet' });
  psbt.spendUTXO(
    inputs.map((inp, i) => ({
      txId: `${i + 1}`.padStart(2, '0').repeat(32),
      outputIndex: i,
      script: inp.script,
      satoshis: inp.satoshis,
      data: inp.data ?? ''
    }))
  );
  for (const out of outputs) {
    psbt.addOutput({
      address: out.address,
      value: out.value,
      data: out.data ?? new Uint8Array()
    });
  }
  psbt.seal();
  inputs.forEach((inp, i) => {
    if (inp.sighashType !== undefined) {
      psbt.data.inputs[i].sighashType = inp.sighashType;
    }
  });
  return psbt.toHex();
}

describe('ProviderController security hardening', () => {
  beforeEach(() => {
    mockEnableSignData = false;
    (permissionService.hasSitePermission as jest.Mock).mockReturnValue(true);
    (permissionService.hasPermission as jest.Mock).mockReturnValue(true);
    mockWallet.getNetworkType.mockReturnValue(NetworkType.TESTNET);
    mockWallet.getCurrentAccount.mockResolvedValue({
      address: walletAddress,
      pubkey: walletPubkey,
      type: 'HD Key Tree'
    });
    mockWallet.isSmallPayOriginApproved.mockReturnValue(true);
    mockWallet.getSmallPaySingleLimit.mockReturnValue(10_000);
    mockWallet.reserveSmallPayment.mockReturnValue({ valid: true, reservationId: 1 });
    mockWallet.pushTx.mockResolvedValue('mocktxid');
    mockWallet.getEnableSignData.mockImplementation(async () => mockEnableSignData);
    mockWallet.signData.mockResolvedValue('mocksig');
    mockWallet.formatOptionsToSignInputs.mockImplementation(async (psbt, options) => {
      const account = { address: walletAddress, pubkey: walletPubkey };
      if (options?.toSignInputs) {
        return formatUserToSignInputs(psbt, options.toSignInputs, account);
      }
      return selectAccountInputs(psbt, account, NetworkType.TESTNET);
    });
  });

  describe('smallPay hardening (C-2)', () => {
    const session = { origin: 'https://dapp.example', name: 'dApp', icon: '' };

    it('rejects SIGHASH_SINGLE (0x03) inputs that leave change outputs uncommitted', async () => {
      const psbtHex = buildTestPsbt({
        inputs: [{ script: walletScript, satoshis: 1_000_000, sighashType: 0x03 }],
        outputs: [
          { address: otherPriv.toAddress().toString(), value: BigInt(1_000) },
          { address: walletAddress, value: BigInt(998_999) }
        ]
      });

      await expect(
        providerController.smallPay({
          session,
          data: { params: { psbtHex } }
        })
      ).rejects.toThrow('SmallPay only auto-signs SIGHASH_ALL (0x01) inputs');
      expect(mockWallet.signPsbt).not.toHaveBeenCalled();
    });

    it('rejects SIGHASH_ALL | ANYONECANPAY (0x81) via options.toSignInputs', async () => {
      const psbtHex = buildTestPsbt({
        inputs: [{ script: walletScript, satoshis: 100_000 }],
        outputs: [
          { address: otherPriv.toAddress().toString(), value: BigInt(1_000) },
          { address: walletAddress, value: BigInt(98_999) }
        ]
      });

      await expect(
        providerController.smallPay({
          session,
          data: {
            params: {
              psbtHex,
              options: { toSignInputs: [{ index: 0, publicKey: walletPubkey, sighashTypes: [0x81] }] }
            }
          }
        })
      ).rejects.toThrow('SmallPay only auto-signs SIGHASH_ALL (0x01) inputs');
      expect(mockWallet.signPsbt).not.toHaveBeenCalled();
    });

    it('rejects options.toSignInputs targeting an uncounted non-P2PKH / foreign-script input', async () => {
      const psbtHex = buildTestPsbt({
        inputs: [
          { script: walletScript, satoshis: 5_000 },
          { script: otherScript, satoshis: 500_000 }
        ],
        outputs: [
          { address: walletAddress, value: BigInt(5_000) },
          { address: otherPriv.toAddress().toString(), value: BigInt(499_999) }
        ]
      });

      await expect(
        providerController.smallPay({
          session,
          data: {
            params: {
              psbtHex,
              options: {
                toSignInputs: [
                  { index: 0, publicKey: walletPubkey },
                  { index: 1, publicKey: walletPubkey }
                ]
              }
            }
          }
        })
      ).rejects.toThrow('SmallPay only auto-signs counted P2PKH wallet inputs');
      expect(mockWallet.signPsbt).not.toHaveBeenCalled();
    });

    it('rejects wallet inputs carrying attached OPCAT on-chain data', async () => {
      const psbtHex = buildTestPsbt({
        inputs: [{ script: walletScript, satoshis: 5_000, data: 'deadbeef' }],
        outputs: [{ address: walletAddress, value: BigInt(4_999) }]
      });

      await expect(
        providerController.smallPay({
          session,
          data: { params: { psbtHex } }
        })
      ).rejects.toThrow('SmallPay cannot auto-spend UTXOs with attached on-chain data');
      expect(mockWallet.signPsbt).not.toHaveBeenCalled();
    });
  });

  describe('signData backend enforcement (M-4)', () => {
    it('refuses to sign when enableSignData is disabled in settings', async () => {
      mockEnableSignData = false;
      await expect(
        providerController.signData({
          data: { params: { data: 'aa'.repeat(32), type: 'ecdsa' } }
        })
      ).rejects.toThrow(/signData is disabled/);
      expect(mockWallet.signData).not.toHaveBeenCalled();
    });

    it('signs when enableSignData is enabled', async () => {
      mockEnableSignData = true;
      const sig = await providerController.signData({
        data: { params: { data: 'aa'.repeat(32), type: 'ecdsa' } }
      });
      expect(sig).toBe('mocksig');
    });
  });
});
