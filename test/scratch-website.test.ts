import {expect, test} from 'vitest';
import fs from 'node:fs';
import * as SBDL from '../src/export-node.ts';

/**
 * These tests talk to the real Scratch website. CI and offline development must
 * not fail because a third party is unreachable, so probe it once and skip the
 * network-dependent tests when it is down.
 */
const scratchReachable = await (async () => {
    try {
        const response = await fetch('https://api.scratch.mit.edu/projects/437419376', {
            signal: AbortSignal.timeout(8000)
        });
        return response.ok;
    } catch {
        return false;
    }
})();

const networkTest = test.skipIf(!scratchReachable);

networkTest('get latest from ID', async () => {
    const project = await SBDL.downloadProjectFromID('140947879');
    expect(project.type).toBe('sb3');
    expect(project.title).toBe('Insertion Sort');
}, 120000);

networkTest('get metadata for shared project', async () => {
    const metadata = await SBDL.getProjectMetadata('437419376');
    expect(metadata.title).toBe('Bouncing');
    expect(metadata.id).toBe(437419376);
    expect(metadata.author.username).toBe('TestMuffin');
    expect(metadata.project_token).toBeTypeOf('string');
}, 120000);

networkTest('get metadata for unshared project', async () => {
    try {
        await SBDL.getProjectMetadata('721028192');
        expect.fail('Expected getProjectMetadata to reject');
    } catch (e) {
        expect((e as Error).name).toBe('CanNotAccessProjectError');
    }
}, 120000);
