import { readFileSync } from "node:fs";
import { createLogger, createServer } from "vite";

const [, , tls, apiOrigin] = process.argv;
const web = new URL(process.env.VITE_SYNC_API_ORIGIN);
const logger = createLogger();
const report = logger.error;
// Vite includes the request URL in proxy errors. SignalR URLs can carry tokens.
logger.error = (message, options) => {
  if (message.includes("proxy error:")) report("Cannot reach the local API.");
  else report(message, options);
};

const server = await createServer({
  root: "apps/web",
  customLogger: logger,
  plugins: [
    {
      name: "devenv-web-origin",
      configureServer({ middlewares }) {
        middlewares.use((req, res, next) => {
          if (
            req.method !== "GET" ||
            (req.headers[":authority"] ?? req.headers.host) !== `localhost:${web.port}` ||
            req.headers["sec-fetch-mode"] !== "navigate" ||
            req.headers["sec-fetch-dest"] !== "document" ||
            !req.url?.startsWith("/") ||
            /^\/api(?:\/|\?|$)/i.test(req.url)
          ) {
            return next();
          }
          // Omit the fragment so the browser carries invitation links across the redirect.
          res.writeHead(302, { Location: web.origin + req.url });
          res.end();
        });
      },
    },
  ],
  server: {
    host: web.hostname,
    port: Number(web.port),
    strictPort: true,
    https: {
      key: readFileSync(`${tls}/key.pem`),
      cert: readFileSync(`${tls}/cert.pem`),
    },
    proxy: {
      "/api/": {
        target: apiOrigin,
        ws: true,
        headers: { "X-Forwarded-Proto": "https", "X-Forwarded-For": "127.0.0.1" },
      },
    },
  },
});
await server.listen();
server.printUrls();
