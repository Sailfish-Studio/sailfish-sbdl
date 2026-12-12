import {expect, test} from 'vitest';
import fs from 'node:fs';
import * as SBDL from '../src/export-node.ts';
import {getFixturePath, arrayBufferSerializer} from './test-utilities.ts';

expect.addSnapshotSerializer(arrayBufferSerializer);

test('option to disable compression', async () => {
    const project = await SBDL.downloadProjectFromBuffer(fs.readFileSync(getFixturePath('minimal-sb3.json')), {
        compress: false
    });
    expect(project).toMatchSnapshot();
});
