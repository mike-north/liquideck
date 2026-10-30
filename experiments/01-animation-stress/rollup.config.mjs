import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";
import path from "node:path";
import url from "node:url";

const sdPlugin = "com.liquideck.lab.anim.sdPlugin";

/** Bundles src/plugin.ts into the .sdPlugin folder the Stream Deck app runs. */
export default {
  input: "src/plugin.ts",
  output: {
    file: `${sdPlugin}/bin/plugin.js`,
    format: "es",
    sourcemap: true,
    sourcemapPathTransform: (rel, map) => url.pathToFileURL(path.resolve(path.dirname(map), rel)).href,
  },
  plugins: [
    typescript({ mapRoot: ".", tsconfig: "tsconfig.json", noEmitOnError: false }),
    nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
    commonjs(),
  ],
  external: [],
};
