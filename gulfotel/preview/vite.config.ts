import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"
export default defineConfig({ base: "./", plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true, rollupOptions: { output: { inlineDynamicImports: true, entryFileNames: "app.js", assetFileNames: "[name][extname]" } } } })
