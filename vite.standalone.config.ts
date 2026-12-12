import {defineConfig} from 'vite';

// Single-file browser bundle for `<script>` users. This is the only build step Vite's
// library mode cannot produce from the main config (which builds the website).
export default defineConfig({
    build: {
        lib: {
            entry: 'src/export-standalone.ts',
            name: 'SBDL',
            formats: ['iife'],
            fileName: () => 'bundle-standalone.js'
        },
        outDir: 'lib',
        emptyOutDir: true,
        sourcemap: false
    }
});
