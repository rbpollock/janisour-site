// Verifies that the Taquito method calls used by the wallet bridge encode the
// objkt marketplace fulfill_ask parameters correctly for every marketplace
// contract version present in the catalogue. No wallet or transaction needed.
import { TezosToolkit, MichelsonMap } from "@taquito/taquito";

const V2 = "KT1WvzYHCNBvDSdwafTHv7nJ1dWmZ8GCYuuC";
const Tezos = new TezosToolkit("https://rpc.tzkt.io/mainnet");

const cases = [
  { mp: "KT1SwbTqhSKF6Pdokiu1K4Fpi17ahPPzmt1X", ask: 12853124, amount: 115000000 },
  { mp: "KT1Xjap1TwmDR1d8yEd8ErkraAj2mbdMrPZY", ask: 11467755, amount: 4000000 },
  { mp: "KT1CePTyk6fk4cFr6fasY5YXPGks6ttjSLp4", ask: 10000146, amount: 47000000 },
  { mp: V2, ask: 4294081, amount: 50000000 },
];

let failed = 0;
for (const t of cases) {
  try {
    const c = await Tezos.contract.at(t.mp);
    const m =
      t.mp === V2
        ? c.methodsObject.fulfill_ask({ ask_id: t.ask, proxy: null })
        : c.methodsObject.fulfill_ask({
            ask_id: t.ask,
            amount: 1,
            proxy_for: null,
            condition_extra: null,
            referrers: new MichelsonMap(),
          });
    const tp = await m.toTransferParams({ amount: t.amount, mutez: true });
    console.log("OK  ", t.mp, "entry:", tp.method, "amount:", tp.amount, "params:", JSON.stringify(tp.parameter).slice(0, 180));
  } catch (e) {
    failed++;
    console.log("FAIL", t.mp, String(e && e.message ? e.message : e).slice(0, 300));
  }
}
process.exit(failed ? 1 : 0);
