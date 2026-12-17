import { defineConfig, loadEnv } from "vite";
import { createApi } from "./src/api.ts";
import { memoryStore } from "./src/workflow.ts";

export default defineConfig(({ mode }) => {
  if (loadEnv(mode, process.cwd()).VITE_API_ORIGIN) return {};
  const api = createApi(memoryStore(), "local-demo");
  return {
    plugins: [{
      name: "local-shelter-api",
      configureServer(server) {
        server.middlewares.use("/api", (incoming, outgoing) => {
          void (async () => {
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of incoming) {
              size += chunk.length;
              if (size > 1500000) {
                outgoing.writeHead(413).end();
                return;
              }
              chunks.push(chunk);
            }
            const headers = new Headers();
            for (const [key, value] of Object.entries(incoming.headers)) {
              if (typeof value === "string") headers.set(key, value);
            }
            const response = await api(new Request(`http://localhost/api${incoming.url}`, {
              method: incoming.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
            }));
            outgoing.writeHead(response.status, Object.fromEntries(response.headers));
            outgoing.end(await response.text());
          })().catch(() => outgoing.writeHead(500).end());
        });
      },
    }],
  };
});
