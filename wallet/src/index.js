// Browser wallet bridge for the Janisour gallery.
// Bundled by esbuild into vendor/janis-wallet.js (exposes window.JanisWallet).
//  - Tezos: Beacon (TZIP-10) via @taquito/beacon-wallet, buys from the objkt order book.
//  - EVM: injected provider (MetaMask etc.) via ethers v6 (transient.xyz order book later).
import { Buffer as NodeBuffer } from "buffer";
import processShim from "process";
import { TezosToolkit, MichelsonMap } from "@taquito/taquito";
import { BeaconWallet, BeaconEvent } from "@taquito/beacon-wallet";
import { NetworkType, PermissionScope, SigningType } from "@airgap/beacon-sdk";
import { BrowserProvider } from "ethers";

// Beacon and matrix-js-sdk expect Node globals; the bundle targets the browser.
if (typeof globalThis.Buffer === "undefined") globalThis.Buffer = NodeBuffer;
if (typeof globalThis.process === "undefined") globalThis.process = processShim;

const TEZOS_RPC = "https://rpc.tzkt.io/mainnet";
const Tezos = new TezosToolkit(TEZOS_RPC);

// objkt marketplace contracts. All share `fulfill_ask`; v2 has a 2-field pair.
const OBJKT_V2 = "KT1WvzYHCNBvDSdwafTHv7nJ1dWmZ8GCYuuC";

let beacon = null;
const state = { tez: null, evm: null };
const listeners = new Set();

function snapshot() {
  return { tez: state.tez, evm: state.evm };
}
function emit() {
  const s = snapshot();
  for (const fn of listeners) {
    try { fn(s); } catch (e) { /* ignore listener errors */ }
  }
}

async function getBeacon() {
  if (beacon) return beacon;
  // Optional WalletConnect (Reown) project id for mobile wallets; set
  // window.JANIS_WALLETCONNECT_PROJECT_ID in index.html once you have one.
  // Without it Beacon falls back to its demo project id (extension + Matrix
  // wallets still work, WalletConnect pairings are for testing only).
  const wcProjectId = (typeof window !== "undefined" && window.JANIS_WALLETCONNECT_PROJECT_ID) || "";
  beacon = new BeaconWallet({
    name: "Janisour",
    iconUrl: (typeof location !== "undefined" ? location.origin : "") + "/icon-192.png",
    network: { type: NetworkType.MAINNET },
    ...(wcProjectId ? { walletConnectOptions: { projectId: wcProjectId } } : {}),
  });
  // React to account changes / permission grants from the wallet even if they
  // land slightly after requestPermissions() resolves (esp. mobile P2P relays).
  try {
    beacon.subscribeToEvent(BeaconEvent.ACTIVE_ACCOUNT_SET, () => { refreshTezos(); }).catch(() => {});
    beacon.subscribeToEvent(BeaconEvent.PERMISSION_REQUEST_SUCCESS, () => { refreshTezos(); }).catch(() => {});
  } catch (e) { /* ignore */ }
  return beacon;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    Promise.resolve(promise).then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); }
    );
  });
}

// Balance comes from an RPC call and must never block showing the connected wallet.
async function fetchBalance(address) {
  try {
    const bal = await withTimeout(Tezos.tz.getBalance(address), 8000);
    const n = typeof bal.toNumber === "function" ? bal.toNumber() : Number(bal);
    if (state.tez && state.tez.address === address && state.tez.balanceMutez !== n) {
      state.tez = { ...state.tez, balanceMutez: n };
      emit();
    }
  } catch (e) { /* RPC slow/blocked — keep the address, balance stays null */ }
}

async function refreshTezos(keepExisting = false) {
  try {
    const b = await getBeacon();
    const acct = await b.getActiveAccount();
    if (acct && acct.address) {
      Tezos.setWalletProvider(b);
      const same = state.tez && state.tez.address === acct.address;
      state.tez = {
        address: acct.address,
        balanceMutez: same ? state.tez.balanceMutez : null,
        network: acct.network ? acct.network.type : "mainnet",
      };
      emit();
      fetchBalance(acct.address);
    } else if (!keepExisting) {
      state.tez = null;
    }
  } catch (e) {
    if (!keepExisting) state.tez = null;
  }
  emit();
  return state.tez;
}

async function connectTezos() {
  const b = await getBeacon();
  // Beacon v4.9 no longer accepts `network` here — it is set on the
  // BeaconWallet/DAppClient instance (see getBeacon). Only scopes are allowed.
  const res = await b.requestPermissions({ scopes: [PermissionScope.OPERATION_REQUEST, PermissionScope.SIGN] });
  // Show the connected account straight from the permission response; do not
  // wait for any RPC call or a second Beacon lookup.
  const addr = (res && (res.address || (res.accountInfo && res.accountInfo.address))) || null;
  if (addr) {
    Tezos.setWalletProvider(b);
    state.tez = { address: addr, balanceMutez: null, network: "mainnet" };
    emit();
  }
  // Reconcile with Beacon's persisted account (also fetches balance async).
  const acct = await refreshTezos(!!addr);
  return acct || state.tez;
}

async function disconnectTezos() {
  try {
    if (beacon) await beacon.clearActiveAccount();
  } catch (e) { /* ignore */ }
  state.tez = null;
  emit();
}

/**
 * Buy one edition from the objkt order book.
 * @param {{contract:string, askId:number, priceMutez:number, marketplace?:string, amount?:number}} p
 */
async function buyObjkt(p) {
  if (!state.tez) throw new Error("Connect a Tezos wallet first");
  const amount = Math.max(1, Number(p.amount || 1));
  const total = Number(p.priceMutez) * amount;
  // Taquito v25: operations signed by a wallet provider must go through the
  // Wallet API (Tezos.wallet.at). Tezos.contract.at only works with a local signer.
  const c = await Tezos.wallet.at(p.marketplace || p.contract);
  let op;
  if (p.marketplace === OBJKT_V2) {
    op = await c.methodsObject
      .fulfill_ask({ ask_id: Number(p.askId), proxy: null })
      .send({ amount: total, mutez: true });
  } else {
    const referrers = new MichelsonMap();
    op = await c.methodsObject
      .fulfill_ask({
        ask_id: Number(p.askId),
        amount,
        proxy_for: null,
        condition_extra: null,
        referrers,
      })
      .send({ amount: total, mutez: true });
  }
  const hash = op.opHash || op.hash;
  if (typeof p.onApproved === "function") {
    try { p.onApproved({ hash, opHash: hash }); } catch (e) { /* ignore */ }
  }
  let confirmed = false;
  try {
    await op.confirmation(1, 120);
    confirmed = true;
  } catch (e) { /* wallet may return before indexing; hash is still valid */ }
  return { hash, opHash: hash, confirmed };
}

/** Sign an admin login payload (TZIP-10 MICHELINE hex, starting with 05) with the connected Tezos wallet. */
async function signAdminPayload(payload) {
  const b = await getBeacon();
  const acct = await b.getActiveAccount();
  if (!acct || !acct.address) throw new Error("Connect a Tezos wallet first");
  const client = b.client;
  if (!client || typeof client.requestSignPayload !== "function") {
    throw new Error("This wallet does not support message signing");
  }
  let res;
  try {
    res = await client.requestSignPayload({ payload: String(payload || ""), signingType: SigningType.MICHELINE });
  } catch (e) {
    const msg = String((e && (e.message || e.description)) || e);
    if (/scope|permission|not granted/i.test(msg)) {
      throw new Error("This wallet session cannot sign yet — disconnect and reconnect the wallet to grant the sign permission.");
    }
    throw e;
  }
  const sig = res && (res.signature || res.sig);
  if (!sig) throw new Error("Wallet returned no signature");
  return { address: acct.address, signature: sig, publicKey: acct.publicKey || null };
}

async function connectEvm() {
  if (typeof window === "undefined" || !window.ethereum) {
    throw new Error("No EVM wallet detected in this browser (install MetaMask or another injected wallet).");
  }
  const provider = new BrowserProvider(window.ethereum);
  const accounts = await provider.send("eth_requestAccounts", []);
  const net = await provider.getNetwork();
  state.evm = { address: accounts[0], chainId: Number(net.chainId) };
  emit();
  return state.evm;
}

function disconnectEvm() {
  state.evm = null;
  emit();
}

async function restore() {
  await refreshTezos();
  try {
    if (typeof window !== "undefined" && window.ethereum) {
      const accounts = await window.ethereum.request({ method: "eth_accounts" });
      if (accounts && accounts[0]) {
        const provider = new BrowserProvider(window.ethereum);
        const net = await provider.getNetwork();
        state.evm = { address: accounts[0], chainId: Number(net.chainId) };
      }
    }
  } catch (e) { /* ignore */ }
  emit();
  return snapshot();
}

window.JanisWallet = {
  connectTezos,
  disconnectTezos,
  signAdminPayload,
  buyObjkt,
  connectEvm,
  disconnectEvm,
  restore,
  getState: snapshot,
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
