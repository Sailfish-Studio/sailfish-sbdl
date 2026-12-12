import path from 'node:path';
import crypto from 'node:crypto';

// vitest snapshots do not handle ArrayBuffers properly by default
export const arrayBufferSerializer = {
    serialize: (value: ArrayBuffer): string => {
        const hash = crypto.createHash('sha256').update(new Uint8Array(value)).digest('hex');
        return `ArrayBuffer [SHA-256 ${hash}]`;
    },
    test: (val: unknown): boolean => val instanceof ArrayBuffer
};

export const getFixturePath = (name: string): string => path.join(import.meta.dirname, 'fixtures', name);
