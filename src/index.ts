/**
 * Default package entry point.
 *
 * Node.js consumers get the Node.js environment setup (direct Scratch API access) via
 * `export-node.ts`; browser bundlers resolve the `browser` export condition to
 * `export-web.ts`.
 */
export * from './export-node.ts';
