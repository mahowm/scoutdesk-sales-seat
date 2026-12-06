import { registerHooks } from "node:module";

const empty = new URL("./empty-server-only.mjs", import.meta.url).href;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: empty, shortCircuit: true };
    return next(specifier, context);
  },
});
