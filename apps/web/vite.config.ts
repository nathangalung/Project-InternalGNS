import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import path from "node:path"
import { visualizer } from "rollup-plugin-visualizer"

const plugins = [
  tanstackRouter({
    target: "react",
    routesDirectory: "./src/routes",
    generatedRouteTree: "./src/routeTree.gen.ts",
    autoCodeSplitting: true,
  }),
  react(),
  tailwindcss(),
]

if (process.env.ANALYZE === "true") {
  plugins.push(visualizer({ open: true, gzipSize: true, brotliSize: true }))
}

export default defineConfig({
  plugins,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    port: 5174,
    // Watching these reloaded pages mid-test.
    watch: {
      ignored: ["**/e2e/.results/**", "**/e2e/.report/**", "**/e2e/.auth/**", "**/coverage/**"],
    },
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: true,
      },
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // Groups pull in their dependencies.
        codeSplitting: {
          groups: [
            {
              name: "tanstack-vendor",
              test: /[\\/]node_modules[\\/](react|react-dom|@tanstack[\\/]react-query|@tanstack[\\/]react-router)[\\/]/,
            },
          ],
        },
      },
    },
  },
})
