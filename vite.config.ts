import {defineConfig} from 'vite';

// Our website is just a single page. Use relative base path so that it can work from any folder
// without configuration.
export default defineConfig({
    base: './'
});
