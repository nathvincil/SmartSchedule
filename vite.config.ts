import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8787",
    },
  },
  build: {
    outDir: "dist",
    target: "es2020",
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replaceAll("\\", "/");
          if (!normalized.includes("/node_modules/")) return undefined;
          if (/\/node_modules\/(?:@firebase\/(?:firestore|webchannel-wrapper)|firebase\/firestore)\//.test(normalized)) return "vendor-firestore";
          if (/\/node_modules\/(?:@firebase\/auth|firebase\/auth)\//.test(normalized)) return "vendor-firebase-auth";
          if (/\/node_modules\/(?:@firebase|firebase)\//.test(normalized)) return "vendor-firebase";
          if (/\/node_modules\/(?:@capacitor|@capacitor-firebase)\//.test(normalized)) return "vendor-capacitor";
          if (/\/node_modules\/leaflet\//.test(normalized)) return "vendor-maps";
          if (/\/node_modules\/(?:motion|framer-motion)\//.test(normalized)) return "vendor-motion";
          if (/\/node_modules\/lucide-react\//.test(normalized)) return "vendor-icons";
          if (/\/node_modules\/(?:react|react-dom|scheduler)\//.test(normalized)) return "vendor-react";
          return undefined;
        },
      },
    },
  },
});
