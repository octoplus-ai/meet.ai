import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { localApi } from "./dev/api.js";

export default defineConfig(({ mode, command }) => {
  if (command === "serve") {
    const env = loadEnv(mode, process.cwd(), "");
    for (const [name, value] of Object.entries(env)) if (process.env[name] === undefined) process.env[name] = value;
  }
  return {
    plugins: [react(), tailwindcss(), ...(command === "serve" ? [localApi(process.cwd())] : [])],
    server: { host: "127.0.0.1", port: 5173, open: false },
    build: {
      rollupOptions: {
        output: {
          // Split heavy, stable vendor code out of the single app chunk. These now download in
          // parallel with the app code AND stay cached across deploys (an app-code change no longer
          // busts the vendor cache), so repeat visits and first paint are faster. recharts + its d3
          // deps are the biggest single slice of the old ~1.2MB monolith.
          manualChunks: {
            react: ["react", "react-dom"],
            recharts: ["recharts"],
            icons: ["lucide-react"],
          },
        },
      },
    },
  };
});
