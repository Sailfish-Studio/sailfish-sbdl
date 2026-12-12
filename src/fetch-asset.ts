import {HTTPError} from './errors.ts';

// Wrapper around fetch() to make asset downloading more reliable.
//  - Maximum number of concurrent fetch() is limited and queued. Chrome in particular
//    tends to throw errors when you start too many fetch() at once.
//  - Requests are retried with randomized backoff between attempts.
//  - If an asset is determined to not exist, retries are cancelled.
//  - Handles assets.scratch.mit.edu status code quirks.

// Originally inspired by scratch-storage's safer-fetch module.

interface QueueEntry {
    resolve: (buffer: ArrayBuffer | null) => void;
    reject: (reason: unknown) => void;
    url: string;
    options?: RequestInit;
}

let currentFetches = 0;
const queue: QueueEntry[] = [];

const MAX_ATTEMPTS = 3;
const MAX_CONCURRENT = 100;
const RETRY_DELAY = 5000;

const finishedFetch = (): void => {
    currentFetches--;
    checkStartNextFetch();
};

const startNextFetch = ({resolve, reject, url, options}: QueueEntry): void => {
    let firstError: unknown;
    let attempts = 0;

    const attemptToFetch = (): Promise<ArrayBuffer | null> => fetch(url, options)
        .then((res) => {
            if (res.ok) {
                return res.arrayBuffer();
            }

            // Don't retry if the asset doesn't exist.
            // assets.scratch.mit.edu returns 503 instead of 404 for unknown assets for unknown reasons.
            // eg. https://assets.scratch.mit.edu/00000000000000000000000000000000.png
            if (res.status === 404 || res.status === 503) {
                return null;
            }

            throw new HTTPError(url, res.status);
        })
        .catch((error: unknown) => {
            if (error instanceof Error && error.name === 'AbortError') {
                // The error we throw here must be an AbortError.
                throw error;
            }

            console.warn(`Attempt to fetch ${url} failed`, error);
            if (!firstError) {
                firstError = error;
            }

            if (attempts < MAX_ATTEMPTS) {
                attempts++;
                return new Promise<void>((cb) => setTimeout(cb, (attempts + Math.random() - 1) * RETRY_DELAY))
                    .then(attemptToFetch);
            }

            throw new Error(`Failed to fetch ${url}: ${String(firstError)}`);
        });

    attemptToFetch()
        .then((buffer) => {
            finishedFetch();
            resolve(buffer);
        })
        .catch((error: unknown) => {
            finishedFetch();
            reject(error);
        });
};

const findNextFetch = (): QueueEntry | null => {
    while (true) {
        if (queue.length === 0) {
            return null;
        }
        const next = queue.shift()!;
        const options = next.options;
        if (options && options.signal && options.signal.aborted) {
            continue;
        }
        return next;
    }
};

const checkStartNextFetch = (): void => {
    if (currentFetches < MAX_CONCURRENT) {
        const nextFetch = findNextFetch();
        if (nextFetch) {
            currentFetches++;
            startNextFetch(nextFetch);
        }
    }
};

/**
 * @param url The URL to download.
 * @param options Fetch options.
 * @returns ArrayBuffer if loaded. null if does not exist. Rejects if unexpected error.
 */
const fetchAsset = (url: string, options?: RequestInit): Promise<ArrayBuffer | null> => new Promise((resolve, reject) => {
    queue.push({resolve, reject, url, options});
    checkStartNextFetch();
});

export default fetchAsset;
