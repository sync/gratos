// /graphql: gratos-server's own handler, which checks the method, the headers and the body itself.
import { server } from "../../lib/server.server.ts";

const handle = (request: Request): Promise<Response> => server.handle(request);

export { handle as GET, handle as POST, handle as OPTIONS };
