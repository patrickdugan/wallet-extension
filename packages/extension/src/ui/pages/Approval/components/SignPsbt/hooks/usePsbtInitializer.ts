import { useCallback } from 'react';

import { KEYRING_TYPE } from '@/shared/constant';
import { RiskType, TxType } from '@/shared/types';
import {
  findAnyoneCanPayInputs,
  findSighashNoneInputs,
  findSighashSingleInputs
} from '@/background/utils/toSignInputs';

export const usePsbtInitializer = (setTxInfo, setLoading, tools) => {
  const initializePsbt = useCallback(
    async ({
      type,
      psbtHex,
      options,
      sendBitcoinParams,
      session,
      currentAccount,
      wallet,
      prepareSendBTC,
    }) => {
      let txError = '';
      let finalPsbtHex = psbtHex;

      // handle PSBT based on transaction type
      try {
        if (type === TxType.SIGN_TX) {
          if (psbtHex && currentAccount.type === KEYRING_TYPE.KeystoneKeyring) {
            const toSignInputs = await wallet.formatOptionsToSignInputs(psbtHex, options);
            finalPsbtHex = await wallet.signPsbtWithHex(psbtHex, toSignInputs, false);
          }
        } else if (type === TxType.SEND_BITCOIN && sendBitcoinParams) {
          if (!psbtHex) {
            const rawTxInfo = await prepareSendBTC({
              toAddressInfo: { address: sendBitcoinParams.toAddress, domain: '' },
              toAmount: sendBitcoinParams.satoshis,
              feeRate: sendBitcoinParams.feeRate,
              enableRBF: false,
              memo: sendBitcoinParams.memo,
              memos: sendBitcoinParams.memos,
              disableAutoAdjust: true
            });
            finalPsbtHex = rawTxInfo.psbtHex;
          }
          if (finalPsbtHex && currentAccount.type === KEYRING_TYPE.KeystoneKeyring) {
            const toSignInputs = await wallet.formatOptionsToSignInputs(finalPsbtHex, options);
            finalPsbtHex = await wallet.signPsbtWithHex(finalPsbtHex, toSignInputs, false);
          }
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (e: any) {
        txError = e.message;
        tools.toastError(txError);
      }

      // return error status if no PSBT
      if (!finalPsbtHex) {
        setLoading(false);
        setTxInfo((prev) => ({ ...prev, txError }));
        return;
      }

      // continue processing decoded PSBT and preparing signature inputs
      try {
        const decodedPsbt = await wallet.decodePsbt(finalPsbtHex, session?.origin || '');

        let toSignInputs = [];
        if (
          [TxType.SEND_BITCOIN,].includes(type)
        ) {
          toSignInputs = decodedPsbt.inputInfos.map((v, index) => ({
            index,
            publicKey: currentAccount.pubkey
          }));
        } else {
          toSignInputs = await wallet.formatOptionsToSignInputs(finalPsbtHex, options);
        }

        // The backend only sees the sighash declared on the PSBT input; a page can also pick the
        // type through options.toSignInputs[].sighashTypes. Flag SIGHASH_NONE, SIGHASH_SINGLE,
        // and ANYONECANPAY from either source so the risk popover forces explicit acknowledgement.
        const sighashNoneInputs = findSighashNoneInputs(decodedPsbt.inputInfos, toSignInputs);
        if (sighashNoneInputs.length > 0 && !decodedPsbt.risks.some((r) => r.type === RiskType.SIGHASH_NONE)) {
          decodedPsbt.risks.push({
            type: RiskType.SIGHASH_NONE,
            level: 'danger',
            title: 'SIGHASH_NONE signature requested',
            desc:
              `Input ${sighashNoneInputs.join(', ')} will be signed with SIGHASH_NONE. ` +
              'Such a signature does not commit to any output: whoever holds it can move the full value of that input to any address, ' +
              'regardless of the outputs shown on this screen.'
          });
        }

        const sighashSingleInputs = findSighashSingleInputs(decodedPsbt.inputInfos, toSignInputs);
        if (sighashSingleInputs.length > 0 && !decodedPsbt.risks.some((r) => r.type === RiskType.SIGHASH_SINGLE)) {
          decodedPsbt.risks.push({
            type: RiskType.SIGHASH_SINGLE,
            level: 'danger',
            title: 'SIGHASH_SINGLE signature requested',
            desc:
              `Input ${sighashSingleInputs.join(', ')} will be signed with SIGHASH_SINGLE. ` +
              'Such a signature commits only to the output at the same index; all other outputs (including change outputs) can be removed or redirected after signing.'
          });
        }

        const anyoneCanPayInputs = findAnyoneCanPayInputs(decodedPsbt.inputInfos, toSignInputs);
        if (
          anyoneCanPayInputs.length > 0 &&
          !decodedPsbt.risks.some((r) => r.type === RiskType.SIGHASH_ANYONECANPAY)
        ) {
          decodedPsbt.risks.push({
            type: RiskType.SIGHASH_ANYONECANPAY,
            level: 'warning',
            title: 'SIGHASH_ANYONECANPAY signature requested',
            desc:
              `Input ${anyoneCanPayInputs.join(', ')} will be signed with ANYONECANPAY. ` +
              'Other inputs may be added, removed, or replaced after you sign.'
          });
        }

        // handle contract information
        if (options && options.contracts) {
          try {
            const results = await wallet.decodeContracts(options?.contracts || [], {
              address: currentAccount.address,
              publicKey: currentAccount.pubkey
            });

            // update contract information to input and output with null checks
            decodedPsbt.inputInfos.forEach((v) => {
              if (!v) return;
              results.forEach((r) => {
                if (!r) return;
                if (v.address == r.address) v.contract = r;
              });
            });

            decodedPsbt.outputInfos.forEach((v) => {
              if (!v) return;
              results.forEach((r) => {
                if (!r) return;
                if (v.address == r.address) v.contract = r;
              });
            });
          } catch (e) {
            // ignore contract parsing error
          }
        }

        // update status
        setTxInfo({
          decodedPsbt,
          changedBalance: 0,
          psbtHex: finalPsbtHex,
          rawtx: '',
          toSignInputs,
          txError,
          contractResults: []
        });

        setLoading(false);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (e: any) {
        setLoading(false);
        setTxInfo((prev) => ({ ...prev, txError: e.message }));
        tools.toastError(e.message);
      }
    },
    []
  );

  return { initializePsbt };
};
