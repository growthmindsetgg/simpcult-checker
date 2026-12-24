/** a word on looking twice before signing. The extension is somebody else's: say so, and promise nothing for it */
export function SecondLook() {
  return (
    <p>
      Read what your wallet shows before you sign, and refuse if it doesn’t match this page. For a second opinion, a browser extension like{" "}
      <a className="link" href="https://pocketuniverse.app" target="_blank" rel="noopener noreferrer">
        Pocket Universe
      </a>{" "}
      explains transactions in plain words. It’s another company’s, and we haven’t confirmed that it covers Monad.
    </p>
  );
}
