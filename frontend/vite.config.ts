/// <reference types="vitest/config" />
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const api = process.env.NOISEFLOOR_API ?? "http://localhost:8000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@hub": path.resolve(__dirname, "src/hub") } },
  // Game UIs live in ../games, outside this folder.
  server: { port: 5173, fs: { allow: [".."] }, proxy: { "/api": api } },
  test: { environment: "jsdom", globals: true, setupFiles: ["./src/test-setup.ts"], css: false },
});
