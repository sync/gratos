// Grats' MIT notice, quoted whole (packages/gratos/LICENSE, read at build time): Gratos is based
// on Grats, and its documentation adapts Grats' own. Every page's footer links here.
import gratsLicense from "../../../../packages/gratos/LICENSE?raw";

export default function License() {
  return (
    <main className="license-page" id="content" tabIndex={-1}>
      <title>License · Gratos</title>
      <p className="eyebrow">Credit</p>
      <h1>License</h1>
      <p>
        Gratos is based on <a href="https://github.com/captbaritone/grats">Grats</a>, by Jordan
        Eldredge, and its documentation adapts Grats&apos; own. Grats is used under the MIT License:
      </p>
      <pre className="license" data-testid="grats-license">
        {gratsLicense}
      </pre>
    </main>
  );
}
