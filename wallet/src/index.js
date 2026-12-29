// Browser wallet bridge for the Janisour gallery.
// Bundled by esbuild into vendor/janis-wallet.js (exposes window.JanisWallet).
//  - Tezos: Beacon (TZIP-10) via @taquito/beacon-wallet, buys from the objkt order book.
//  - EVM: injected provider (MetaMask etc.) via ethers v6 (transient.xyz order book later).
import { Buffer as NodeBuffer } from "buffer";
import processShim from "process";
import { TezosToolkit, MichelsonMap } from "@taquito/taquito";
import { BeaconWallet } from "@taquito/beacon-wallet";
import { NetworkType, PermissionScope } from "@airgap/beacon-sdk";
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
  return beacon;
}

async function refreshTezos() {
  try {
    const b = await getBeacon();
    const acct = await b.getActiveAccount();
    if (acct && acct.address) {
      Tezos.setWalletProvider(b);
      let balance = null;
      try {
        const bal = await Tezos.tz.getBalance(acct.address);
        balance = typeof bal.toNumber === "function" ? bal.toNumber() : Number(bal);
      } catch (e) { /* RPC may be slow; address is still valid */ }
      state.tez = { address: acct.address, balanceMutez: balance, network: acct.network ? acct.network.type : "mainnet" };
    } else {
      state.tez = null;
    }
  } catch (e) {
    state.tez = null;
  }
  emit();
  return state.tez;
}

async function connectTezos() {
  const b = await getBeacon();
  // Beacon v4.9 no longer accepts `network` here — it is set on the
  // BeaconWallet/DAppClient instance (see getBeacon). Only scopes are allowed.
  await b.requestPermissions({ scopes: [PermissionScope.OPERATION_REQUEST, PermissionScope.SIGN] });
  return refreshTezos();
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
  const c = await Tezos.contract.at(p.marketplace || p.contract);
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
  let confirmed = false;
  try {
    await op.confirmation(1, 120);
    confirmed = true;
  } catch (e) { /* wallet may return before indexing; hash is still valid */ }
  return { hash: op.hash, opHash: op.opHash, confirmed };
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
