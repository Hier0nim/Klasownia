import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { defineConfig, transformWithOxc, type Plugin } from "vite";
import solid from "@solidjs/vite-plugin";

// Relative asset paths let the static build run under a self-hosted subdirectory.
export default defineConfig({
  base: "./",
  plugins: [solid(), offlineShell()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    // Exclude the API and private devenv state from workspace file serving.
    fs: { allow: [".", "../../node_modules"] },
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});

/** Embed only the static shell. Public files are not part of Vite's output bundle. */
function offlineShell(): Plugin {
  return {
    name: "klasownia-offline-shell",
    apply: "build",
    enforce: "post",
    // Hash the final bytes after Vite rewrites lazy imports and their preload dependencies.
    generateBundle: {
      order: "post",
      async handler(_, bundle) {
        const files: Record<string, string> = {};
        for (const [path, file] of Object.entries(bundle)) {
          if (path !== "index.html" && !/^assets\/[\w-]+\.(js|css|woff2)$/.test(path)) continue;
          files[path === "index.html" ? "./" : path] = integrity(
            file.type === "asset" ? file.source : file.code,
          );
        }
        files["favicon.svg"] = integrity(
          await readFile(new URL("./public/favicon.svg", import.meta.url)),
        );
        const manifest = JSON.stringify(files);
        const source = await readFile(new URL("./worker/shell.ts", import.meta.url), "utf8");
        const { code } = await transformWithOxc(source, "shell.ts");
        const version = createHash("sha256").update(manifest).update(code).digest("hex");
        this.emitFile({
          type: "asset",
          fileName: "shell.js",
          source: `const manifest = ${manifest};\nconst version = "${version}";\n${code}`,
        });
      },
    },
  };
}

/** Format the hash for the browser's Request.integrity check. */
function integrity(bytes: string | Uint8Array) {
  return "sha256-" + createHash("sha256").update(bytes).digest("base64");
}
