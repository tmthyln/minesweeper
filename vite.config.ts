import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
import {cloudflare} from '@cloudflare/vite-plugin'

export default defineConfig({
    plugins: [
        vue(),
        // The Cloudflare plugin runs the asset Worker under `vite dev`/`vite build`; skip it under Vitest.
        !process.env.VITEST && cloudflare(),
    ],
    worker: {
        format: 'es',
    },
})
