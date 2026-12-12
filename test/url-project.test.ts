import http from 'node:http';
import fs from 'node:fs';
import type {AddressInfo} from 'node:net';
import {afterAll, beforeAll, expect, test} from 'vitest';
import * as SBDL from '../src/export-node.ts';
import {getFixturePath} from './test-utilities.ts';

// Serve a complete project over HTTP so this test covers the URL code path without
// depending on any third-party hosting.
const fixture = fs.readFileSync(getFixturePath('167118244.sb3'));

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
    server = http.createServer((request, response) => {
        if (request.url === '/example.sb3') {
            response.writeHead(200, {'Content-Type': 'application/octet-stream'});
            response.end(fixture);
        } else {
            response.writeHead(404);
            response.end();
        }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test('load project from URL', async () => {
    const project = await SBDL.downloadProjectFromURL(`${baseUrl}/example.sb3`);
    expect(project.title).toBe('example');
    expect(project.type).toBe('sb3');
}, 120000);

test('missing project URL becomes CanNotAccessProjectError', async () => {
    await expect(SBDL.downloadProjectFromURL(`${baseUrl}/missing.sb3`)).rejects.toMatchObject({
        name: 'CanNotAccessProjectError'
    });
}, 120000);
