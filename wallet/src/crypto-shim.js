// Minimal browser shim for Node's "crypto" module, pulled in transitively by
// Beacon / matrix-js-sdk bundles. Browser code paths use globalThis.crypto
// (getRandomValues); Node-only helpers like randomBytes stay absent so the
// guarded fallbacks in those libraries stay inactive in the browser.
const cryptoShim = {};
export default cryptoShim;
