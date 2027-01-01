import { build } from "esbuild";

const shared = { bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning" };
await build({ ...shared, entryPoints: ["src/cli/bin.ts"], outfile: "dist/cli.js", banner: { js: "#!/usr/bin/env node" } });
await build({ ...shared, entryPoints: ["src/index.ts"], outfile: "dist/index.js", platform: "neutral" });
