// Loads the package entry under plain Node and serves one successful query through every plugin.
// The trace covers every module the entry imports statically, plus any module this one request
// loads lazily; a module that only another path would load (an error, an APQ hit…)
// is not covered.
import {
  apq,
  createServer,
  incremental,
  maskErrors,
  maxDepth,
  readOnly,
  reportErrors,
  serverTiming,
} from "gratos-server";

const schema = { typeDefs: "type Query { count: Int }", fields: {} };
const server = createServer({
  schema,
  rootValue: { count: 1 },
  plugins: [
    apq(),
    reportErrors(() => {}),
    maskErrors(),
    serverTiming(),
    maxDepth(5),
    readOnly(),
    incremental(),
  ],
});
const response = await server.handle(
  new Request("http://localhost/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "{ count }" }),
  }),
);
process.stdout.write(await response.text());
