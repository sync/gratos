/**
 * Gratos' version (package.json's `#version`): packages/gratos/package.json's, read when the app is
 * built (vite.config.ts defines it). The two packages share one version. A module of its own, since
 * only a build has it: the browser tests import app/reload.ts, and so `#host`, in Node.
 */
const version: unknown = import.meta.env["GRATOS_VERSION"];
export const VERSION = typeof version === "string" ? version : "";
