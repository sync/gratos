import { Link } from "react-router";

export default function Home() {
  return (
    <main>
      <h1>Gratos</h1>
      <p>The documentation site&apos;s walking skeleton (docs/plan.html, D0).</p>
      <ul>
        <li>
          <Link to="/docs/getting-started">Getting started</Link>
        </li>
        <li>
          <Link to="/docs/relay">Relay</Link>
        </li>
        <li>
          <Link to="/live">A live subscription</Link>
        </li>
      </ul>
    </main>
  );
}
