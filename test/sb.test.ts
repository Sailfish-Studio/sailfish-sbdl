import fs from 'node:fs';
import * as SBDL from '../src/export-node.ts';
import {getFixturePath} from './test-utilities.ts';
import {expect, test} from 'vitest';

test('sb project from sb', async () => {
    const fixture = getFixturePath('scratch1.sb');
    const originalData = fs.readFileSync(fixture);
    const project = await SBDL.downloadProjectFromBuffer(originalData);
    expect(project.type).toBe('sb');
    expect(project.title).toBe('');
    expect(new Uint8Array(project.arrayBuffer)).toStrictEqual(new Uint8Array(originalData));
});
