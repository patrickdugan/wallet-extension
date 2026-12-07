/**
 * @jest-environment node
 */
import { DefaultSigner, ExtPsbt, PrivateKey, Psbt, Script } from '@opcat-labs/scrypt-ts-opcat';

import { stripPsbtSignatures } from './psbt';

describe('stripPsbtSignatures', () => {
  it('removes partial and final signatures while preserving inputs and outputs', async () => {
    const priv = PrivateKey.fromWIF('cUhsuuDEfD6uz5hoKgXA6oPF5MwJWanbRSMAJcEWYLfQc9Hz5ZwW');
    const addr = priv.toAddress().toString();
    const script = Script.fromAddress(priv.toAddress()).toHex();

    const psbt = new ExtPsbt({ network: 'opcat-testnet' });
    psbt.spendUTXO([
      {
        txId: '11'.repeat(32),
        outputIndex: 0,
        script,
        satoshis: 100_000,
        data: ''
      }
    ]);
    psbt.addOutput({ address: addr, value: BigInt(90_000), data: new Uint8Array() });
    psbt.seal();
    await psbt.signAndFinalize(new DefaultSigner(priv));

    const signedHex = psbt.toHex();
    expect(Psbt.fromHex(signedHex).data.inputs[0].finalScriptSig).toBeDefined();

    const strippedHex = stripPsbtSignatures(signedHex);
    const stripped = Psbt.fromHex(strippedHex);
    expect(stripped.data.inputs[0].finalScriptSig).toBeUndefined();
    expect(stripped.data.inputs[0].partialSig).toBeUndefined();
    expect(stripped.txInputs).toHaveLength(1);
    expect(stripped.txOutputs).toHaveLength(1);
    expect(BigInt(stripped.txOutputs[0].value)).toBe(BigInt(90_000));
  });
});
