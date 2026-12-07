import { KEYRING_TYPE } from '@/shared/constant';
import { RawTxInfo, TxType } from '@/shared/types';
import { Header } from '@/ui/components';
import { useI18n } from '@/ui/hooks/useI18n';
import { useCurrentAccount } from '@/ui/state/accounts/hooks';
import { usePushBitcoinTxCallback } from '@/ui/state/transactions/hooks';
import { useLocationState, useWallet } from '@/ui/utils';
import { ExtPsbt } from '@opcat-labs/scrypt-ts-opcat';

import { SignPsbt } from '../Approval/components';
import { useNavigate } from '../MainRoute';

interface LocationState {
  rawTxInfo: RawTxInfo;
}

export default function TxConfirmScreen() {
  const { t } = useI18n();
  const { rawTxInfo } = useLocationState<LocationState>();
  const navigate = useNavigate();
  const wallet = useWallet();
  const currentAccount = useCurrentAccount();
  const pushBitcoinTx = usePushBitcoinTxCallback();
  return (
    <SignPsbt
      header={
        <Header
          onBack={() => {
            window.history.go(-1);
          }}
        />
      }
      params={{ data: { psbtHex: rawTxInfo.psbtHex, type: TxType.SEND_BITCOIN, rawTxInfo } }}
      handleCancel={() => {
        window.history.go(-1);
      }}
      handleConfirm={async (res) => {
        try {
          let rawtx = '';
          const candidatePsbtHex = res?.psbtHex || rawTxInfo?.psbtHex;

          if (candidatePsbtHex) {
            let signedPsbtHex = candidatePsbtHex;
            // Sign only on explicit confirmation for software keyrings; Keystone returns signed PSBT in `res`.
            if (currentAccount.type !== KEYRING_TYPE.KeystoneKeyring) {
              const toSignInputs = await wallet.formatOptionsToSignInputs(candidatePsbtHex);
              signedPsbtHex = await wallet.signPsbtWithHex(candidatePsbtHex, toSignInputs, true);
            }
            const psbt = ExtPsbt.fromHex(signedPsbtHex);
            try {
              psbt.finalizeAllInputs();
            } catch (e) {
              // ignore if already finalized
            }
            rawtx = psbt.extractTransaction().toHex();
          } else if (res && res.rawtx) {
            rawtx = res.rawtx;
          } else if (rawTxInfo && rawTxInfo.rawtx) {
            rawtx = rawTxInfo.rawtx;
          } else {
            throw new Error(t('invalid_transaction_data'));
          }

          const { success, txid, error } = await pushBitcoinTx(rawtx);
          if (success) {
            navigate('TxSuccessScreen', { txid });
          } else {
            throw new Error(error);
          }
        } catch (e) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          navigate('TxFailScreen', { error: (e as any).message });
        }
      }}
    />
  );
}
