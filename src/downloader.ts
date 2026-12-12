import JSZip from '@sailfish/jszip';
import * as ExtendedJSON from '@sailfish/json';
import {AbortError, CanNotAccessProjectError, HTTPError} from './errors.ts';
import fetchAsset from './fetch-asset.ts';
import fetchAsArrayBufferWithProgress from './fetch-with-progress.ts';
import environment from './environment.ts';
import {
    DEFAULT_ASSET_HOST,
    PROJECT_META_FALLBACK_ORIGIN,
    PROJECT_META_ORIGIN,
    SCRATCH_API_ORIGIN,
    SCRATCH_PROJECTS_ORIGIN
} from './service-endpoints.ts';

export type ProjectType = 'sb' | 'sb2' | 'sb3';

export interface DownloadedProject {
    title: string;
    type: ProjectType;
    arrayBuffer: ArrayBuffer;
}

export type ProgressType = 'metadata' | 'project' | 'assets' | 'compress';

export interface Options {
    /** Called periodically with progress updates. */
    onProgress?: (type: ProgressType, loaded: number, total: number) => void;
    /** The date to use for the "last modified" time in generated projects. If not set, defaults to an arbitrary date in the past. */
    date?: Date;
    /** Whether to compress generated projects or not. Compressed projects take longer to generate but are much smaller. Defaults to true. */
    compress?: boolean;
    /** An AbortSignal that can be used to cancel the download. */
    signal?: AbortSignal;
    /** The URL from which to download assets from. $id is replaced with the asset ID (md5ext). */
    assetHost?: string;
    /** Called during the download to access project.json. Return an object to replace project.json. */
    processJSON?: (type: ProjectType, data: unknown) => unknown | Promise<unknown>;
}

interface ParsedOptions extends Options {
    assetHost: string;
}

interface StoredFile {
    path: string;
    data: ArrayBuffer;
}

interface DownloadResult {
    zip: JSZip;
    downloadedAssets: number;
    modifiedJSON: boolean;
}

/**
 * Options with every default filled in.
 */
const parseOptions = (givenOptions?: Options): ParsedOptions => Object.assign({
    // Default asset host for scratch.mit.edu
    assetHost: DEFAULT_ASSET_HOST
}, givenOptions ?? {});

const throwIfAborted = (options: Options): void => {
    // Browser support for AbortSignal.prototype.throwIfAborted() is not good.
    if (options.signal && options.signal.aborted) {
        throw new AbortError();
    }
};

interface AssetProgressTarget {
    fetching: (md5ext: string) => void;
    fetched: (md5ext: string) => void;
}

const makeAssetProgressTarget = (options: Options): AssetProgressTarget => {
    let totalAssets = 0;
    let loadedAssets = 0;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let isDone = false;

    const emitProgressUpdate = (): void => {
        throwIfAborted(options);

        if (isDone) {
            throw new Error('Asset progress target used after completion');
        } else if (totalAssets === loadedAssets) {
            // When we're done, don't wait for the timeout as by the time that finishes,
            // some other event may have been emitted and we would then overwrite it and
            // be out of order.
            isDone = true;
            if (options.onProgress) {
                options.onProgress('assets', loadedAssets, totalAssets);
            }
            clearTimeout(timeout ?? undefined);
            timeout = null;
        } else if (!timeout) {
            timeout = setTimeout(() => {
                throwIfAborted(options);
                timeout = null;
                if (options.onProgress) {
                    options.onProgress('assets', loadedAssets, totalAssets);
                }
            });
        }
    };

    return {
        fetching: (_md5ext: string) => {
            totalAssets++;
            emitProgressUpdate();
        },
        fetched: (_md5ext: string) => {
            loadedAssets++;
            emitProgressUpdate();
        }
    };
};

const storeProjectJSON = async (
    zip: JSZip,
    type: ProjectType,
    projectData: unknown,
    options: Options
): Promise<boolean> => {
    if (options.processJSON) {
        const newData = await options.processJSON(type, projectData);
        throwIfAborted(options);

        if (newData) {
            zip.file('project.json', ExtendedJSON.stringify(newData));
            return true;
        }
    }

    // If project.json is already in the zip, don't overwrite it as that would lose
    // possibly interesting data from sb2 projects with comments in the JSON.
    if (!zip.file('project.json')) {
        zip.file('project.json', ExtendedJSON.stringify(projectData));
        return true;
    }

    return false;
};

const isAbortError = (error: unknown): boolean => (
    typeof error === 'object' &&
    error !== null &&
    (error as {name?: unknown}).name === 'AbortError'
);

/**
 * Browser support for Array.prototype.flat is not to the level we want.
 */
const flat = <T>(array: T[][]): T[] => {
    const result: T[] = [];
    for (const i of array) {
        if (Array.isArray(i)) {
            for (const j of i) {
                result.push(j);
            }
        } else {
            result.push(i);
        }
    }
    return result;
};

const isScratch1Project = (uint8array: Uint8Array): boolean => {
    const MAGIC = 'ScratchV';
    for (let i = 0; i < MAGIC.length; i++) {
        if (uint8array[i] !== MAGIC.charCodeAt(i)) {
            return false;
        }
    }
    return true;
};

const isProbablyJSON = (uint8array: Uint8Array): boolean => uint8array[0] === '{'.charCodeAt(0);

interface SB2Costume {
    costumeName: string;
    baseLayerID?: number;
    baseLayerMD5: string;
    bitmapResolution: number;
    rotationCenterX: number;
    rotationCenterY: number;
    textLayerID?: number;
    textLayerMD5?: string;
}

interface SB2Sound {
    soundName: string;
    soundID?: number;
    md5: string;
    sampleCount: number;
    rate: number;
    format: string;
}

interface SB2ListMonitor {
    listName: string;
}

interface SB2VariableMonitor {
    target: string;
}

interface SB2Sprite {
    costumes?: SB2Costume[];
    sounds?: SB2Sound[];
}

type SB2Child = SB2ListMonitor | SB2VariableMonitor | SB2Sprite;

interface SB2Project {
    costumes?: SB2Costume[];
    sounds?: SB2Sound[];
    children: SB2Child[];
    objName: string;
}

const isMonitor = (child: SB2Child): child is SB2ListMonitor | SB2VariableMonitor => (
    'listName' in child || 'target' in child
);

const downloadScratch2 = async (
    projectData: SB2Project,
    zip: JSZip | null,
    options: ParsedOptions
): Promise<DownloadResult> => {
    const progressTarget = makeAssetProgressTarget(options);
    const zipped = zip ?? new JSZip();

    // sb2 files have two ways of storing references to files.
    // In the online editor they use md5 hashes ("md5ext" because they also have an extension).
    // In the offline editor they use separate integer file IDs for images and sounds.
    // We need the sb2 to use those integer file IDs, but the ones from the Scratch API don't have those, so we create them ourselves

    const getExtension = (md5ext: string): string => md5ext.split('.')[1] || '';

    const fetchAndStoreAsset = async (md5ext: string, id: number): Promise<StoredFile | null> => {
        progressTarget.fetching(md5ext);

        // assetHost will never be undefined here because of parseOptions()
        const arrayBuffer = await fetchAsset(options.assetHost.replace('$id', md5ext), {
            headers: environment.headers
        });

        progressTarget.fetched(md5ext);
        if (!arrayBuffer) {
            return null;
        }

        const path = `${id}.${getExtension(md5ext)}`;
        return {
            path,
            data: arrayBuffer
        };
    };

    const downloadAssets = (costumes: SB2Costume[], sounds: SB2Sound[]): Promise<Array<StoredFile | null>> => {
        const md5extToId = new Map<string, number>();
        const needToFetch: string[] = [];

        // First pass: see which assets are already in the zip, as that determines
        // which asset IDs we can use for fetched assets

        let largestCostumeId = -1;
        for (const costume of costumes) {
            const baseLayerExtension = getExtension(costume.baseLayerMD5) || 'png';
            if ((costume.baseLayerID ?? -1) >= 0 && zipped.file(`${costume.baseLayerID}.${baseLayerExtension}`)) {
                md5extToId.set(costume.baseLayerMD5, costume.baseLayerID!);
                largestCostumeId = Math.max(largestCostumeId, costume.baseLayerID!);
            }

            if (costume.textLayerMD5) {
                if ((costume.textLayerID ?? -1) >= 0 && zipped.file(`${costume.textLayerID}.png`)) {
                    md5extToId.set(costume.textLayerMD5, costume.textLayerID!);
                    largestCostumeId = Math.max(largestCostumeId, costume.textLayerID!);
                }
            }
        }

        let largestSoundId = -1;
        for (const sound of sounds) {
            if ((sound.soundID ?? -1) >= 0 && zipped.file(`${sound.soundID}.${getExtension(sound.md5)}`)) {
                md5extToId.set(sound.md5, sound.soundID!);
                largestSoundId = Math.max(largestSoundId, sound.soundID!);
            }
        }

        // Second pass: assign new IDs to all unknown assets

        let costumeAccumulator = largestCostumeId === -1 ? 0 : largestCostumeId + 1;
        let soundAccumulator = largestSoundId === -1 ? 0 : largestSoundId + 1;
        const assignCostumeId = (md5ext: string): number => {
            if (!md5extToId.has(md5ext)) {
                needToFetch.push(md5ext);
                md5extToId.set(md5ext, costumeAccumulator);
                costumeAccumulator++;
            }
            return md5extToId.get(md5ext)!;
        };
        const assignSoundId = (md5ext: string): number => {
            if (!md5extToId.has(md5ext)) {
                needToFetch.push(md5ext);
                md5extToId.set(md5ext, soundAccumulator);
                soundAccumulator++;
            }
            return md5extToId.get(md5ext)!;
        };

        for (const costume of costumes) {
            if (costume.baseLayerMD5) {
                costume.baseLayerID = assignCostumeId(costume.baseLayerMD5);
            }

            if (costume.textLayerMD5) {
                costume.textLayerID = assignCostumeId(costume.textLayerMD5);
            }
        }

        for (const sound of sounds) {
            if (sound.md5) {
                sound.soundID = assignSoundId(sound.md5);
            }
        }

        // Now we know what to download and where to store it.
        return Promise.all(needToFetch.map(md5ext => fetchAndStoreAsset(md5ext, md5extToId.get(md5ext)!)));
    };

    const targets: SB2Sprite[] = [
        projectData,
        ...projectData.children.filter((c): c is SB2Sprite => !isMonitor(c))
    ];
    const costumes = flat(targets.map((i) => i.costumes || []));
    const sounds = flat(targets.map((i) => i.sounds || []));
    const filesToAdd = (await downloadAssets(costumes, sounds)).filter((i): i is StoredFile => i !== null);

    // Project JSON may be mutated during loading, so add it at the end.
    const modifiedJSON = await storeProjectJSON(zipped, 'sb2', projectData, options);

    // Add files to the zip at the end so the order will be consistent.
    for (const {path, data} of filesToAdd) {
        zipped.file(path, data);
    }

    return {
        downloadedAssets: filesToAdd.length,
        modifiedJSON,
        zip: zipped
    };
};

interface SB3Asset {
    /** md5 checksum of the asset (eg. b7b7898cfcd9ba13e89a4e74dd56a1ff) */
    assetId: string;
    /** file extension of the asset (eg. svg, wav) */
    dataFormat: string;
    /**
     * dataFormat (eg. b7b7898cfcd9ba13e89a4e74dd56a1ff.svg); not guaranteed to exist.
     */
    md5ext?: string;
}

interface SB3Target {
    sounds?: SB3Asset[];
    costumes?: SB3Asset[];
}

interface SB3Project {
    targets: SB3Target[];
}

const downloadScratch3 = async (
    projectData: SB3Project,
    zip: JSZip | null,
    options: ParsedOptions
): Promise<DownloadResult> => {
    const progressTarget = makeAssetProgressTarget(options);
    const zipped = zip ?? new JSZip();

    const prepareAssets = (assets: SB3Asset[]): string[] => {
        const knownMd5exts = new Set<string>();
        const missing: string[] = [];

        for (const asset of assets) {
            // There are some projects with assets with the same assetId but different extension,
            // we need to include each of those so we use md5ext instead of asset id, eg.
            // https://scratch.mit.edu/projects/531881458

            // md5ext may not exist, eg. the "Cake" costume of some old projects where the
            // costume only stores assetId + dataFormat.
            const md5ext = asset.md5ext || `${asset.assetId}.${asset.dataFormat}`;

            // Deduplicate assets to avoid unnecessary requests.
            if (knownMd5exts.has(md5ext)) {
                continue;
            }

            // Don't download assets that are already in the zip
            if (zipped.file(md5ext)) {
                continue;
            }

            knownMd5exts.add(md5ext);
            missing.push(md5ext);
        }

        return missing;
    };

    const addFile = async (md5ext: string): Promise<StoredFile | null> => {
        progressTarget.fetching(md5ext);

        // assetHost will never be undefined here because of parseOptions()
        const arrayBuffer = await fetchAsset(options.assetHost.replace('$id', md5ext), {
            signal: options.signal,
            headers: environment.headers
        });

        progressTarget.fetched(md5ext);

        if (!arrayBuffer) {
            return null;
        }

        return {
            path: md5ext,
            data: arrayBuffer
        };
    };

    const targets = projectData.targets;
    const costumes = flat(targets.map((t) => t.costumes || []));
    const sounds = flat(targets.map((t) => t.sounds || []));
    const assets = prepareAssets([...costumes, ...sounds]);
    const filesToAdd = (await Promise.all(assets.map(addFile))).filter((file): file is StoredFile => file !== null);

    const modifiedJSON = await storeProjectJSON(zipped, 'sb3', projectData, options);

    // Add files to the zip at the end so the order will be consistent.
    for (const {path, data} of filesToAdd) {
        zipped.file(path, data);
    }

    return {
        zip: zipped,
        modifiedJSON,
        downloadedAssets: filesToAdd.length
    };
};

const identifyProjectTypeFromJSON = (projectData: unknown): 'sb2' | 'sb3' | null => {
    if (typeof projectData !== 'object' || projectData === null) {
        return null;
    }
    if (Object.prototype.hasOwnProperty.call(projectData, 'targets')) {
        return 'sb3';
    } else if (Object.prototype.hasOwnProperty.call(projectData, 'objName')) {
        return 'sb2';
    }
    return null;
};

const generateZip = (zip: JSZip, options: Options): Promise<ArrayBuffer> => {
    const date = options.date || new Date('Fri, 31 Dec 2021 00:00:00 GMT');
    for (const file of Object.values(zip.files)) {
        file.date = date;
    }
    return zip.generateAsync({
        type: 'arraybuffer',
        compression: options.compress !== false ? 'DEFLATE' : 'STORE'
    }, (meta) => {
        if (options.onProgress) {
            options.onProgress('compress', meta.percent / 100, 1);
        }
    });
};

/**
 * @param projectData Parsed project.json or stringified JSON.
 * @param options Download options.
 */
export const downloadProjectFromJSON = async (
    projectData: unknown,
    options?: Options
): Promise<DownloadedProject> => {
    const parsedOptions = parseOptions(options);

    let parsedData: unknown = projectData;
    if (typeof projectData === 'string') {
        parsedData = ExtendedJSON.parse(projectData);
    }

    const type = identifyProjectTypeFromJSON(parsedData);

    let downloadedZip: JSZip;
    if (type === 'sb3') {
        downloadedZip = (await downloadScratch3(parsedData as SB3Project, null, parsedOptions)).zip;
    } else if (type === 'sb2') {
        downloadedZip = (await downloadScratch2(parsedData as SB2Project, null, parsedOptions)).zip;
    } else {
        throw new Error(`Unknown project type: ${String(type)}`);
    }

    throwIfAborted(parsedOptions);

    const zippedProject = await generateZip(downloadedZip, parsedOptions);
    throwIfAborted(parsedOptions);

    return {
        title: '',
        type,
        arrayBuffer: zippedProject
    };
};

/**
 * @param data Data of compressed project or project.json
 * @param options Download options.
 */
export const downloadProjectFromBuffer = async (
    data: ArrayBuffer | ArrayBufferView,
    options?: Options
): Promise<DownloadedProject> => {
    const parsedOptions = parseOptions(options);

    throwIfAborted(parsedOptions);

    const originalBuffer = ArrayBuffer.isView(data) ?
        (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer) :
        data;
    const uint8array = new Uint8Array(originalBuffer);

    if (isProbablyJSON(uint8array)) {
        // JSON project. We must download the assets.
        const text = new TextDecoder().decode(originalBuffer);
        return downloadProjectFromJSON(text, parsedOptions);
    }

    if (isScratch1Project(uint8array)) {
        // Scratch 1 project. Return as-is.
        return {
            title: '',
            type: 'sb',
            arrayBuffer: originalBuffer
        };
    }

    // Compressed project. Need to unzip to figure out what type it is.
    let zip: JSZip;
    let resultBuffer = originalBuffer;
    let needToReZip = Boolean(parsedOptions.date);
    try {
        zip = await JSZip.loadAsync(uint8array);
    } catch (e) {
        throw new Error('Cannot parse project: not a zip or sb');
    }

    throwIfAborted(parsedOptions);

    // Copy all files in subdirectories to the root. This makes logic much simpler later on
    // when we download assets or process JSON and ensures that makes our outputs more
    // "normalized".
    for (const oldPath of Object.keys(zip.files)) {
        if (oldPath.endsWith('/') || !oldPath.includes('/')) {
            continue;
        }

        // Array.prototype.at(-1) support is not good enough
        const parts = oldPath.split('/');
        const newPath = parts[parts.length - 1]!;

        if (zip.file(newPath)) {
            throw new Error(`Path conflict ${oldPath}`);
        }

        const oldFile = zip.file(oldPath);
        if (!oldFile) {
            continue;
        }
        zip.file(newPath, await oldFile.async('uint8array'));
        zip.remove(oldPath);
        needToReZip = true;

        throwIfAborted(parsedOptions);
    }

    // Remove the now-empty subdirectories themselves
    for (const path of Object.keys(zip.files)) {
        if (path.includes('/')) {
            zip.remove(path);
            needToReZip = true;
        }
    }

    const projectDataFile = zip.file('project.json');
    if (!projectDataFile) {
        throw new Error('project.json is missing');
    }

    const projectDataText = await projectDataFile.async('text');
    const projectData: unknown = ExtendedJSON.parse(projectDataText);
    const type = identifyProjectTypeFromJSON(projectData);

    throwIfAborted(parsedOptions);

    if (type === 'sb3') {
        const result = await downloadScratch3(projectData as SB3Project, zip, parsedOptions);
        if (result.downloadedAssets > 0 || result.modifiedJSON) {
            needToReZip = true;
        }
    } else if (type === 'sb2') {
        const result = await downloadScratch2(projectData as SB2Project, zip, parsedOptions);
        if (result.downloadedAssets > 0 || result.modifiedJSON) {
            needToReZip = true;
        }
    } else {
        throw new Error(`Unknown project type: ${String(type)}`);
    }

    throwIfAborted(parsedOptions);

    if (needToReZip) {
        resultBuffer = await generateZip(zip, parsedOptions);
        throwIfAborted(parsedOptions);
    }

    return {
        title: '',
        type: type as ProjectType,
        arrayBuffer: resultBuffer
    };
};

export interface ProjectMetadata {
    id: number;
    title: string;
    description: string;
    instructions: string;
    visibility: string;
    public: boolean;
    comments_allowed: boolean;
    is_published: boolean;
    author: {
        id: number;
        username: string;
        scratchteam: boolean;
        history: {joined: string};
        profile: {
            id: number | null;
            images: Record<string, string>;
        };
    };
    image: string;
    images: Record<string, string>;
    history: {
        created: string;
        modified: string;
        shared: string;
    };
    stats: {
        views: number;
        loves: number;
        favorites: number;
        remixes: number;
    };
    remix: {
        parent: number | null;
        root: number | null;
    };
    project_token: string;
}

/**
 * Fetch a project's metadata from the Scratch API.
 * Returned promise rejects when the project is unshared.
 */
export const getProjectMetadata = async (id: string, options?: Options): Promise<ProjectMetadata> => {
    const parsedOptions = parseOptions(options);
    const urls = (
        environment.canAccessScratchAPI ?
        [
            `${SCRATCH_API_ORIGIN}/projects/${id}`
        ] :
        [
            `${PROJECT_META_ORIGIN}/api/projects/${id}`,
            `${PROJECT_META_FALLBACK_ORIGIN}/api/projects/${id}`
        ]
    );
    let firstError: unknown = null;
    for (const url of urls) {
        try {
            const response = await fetch(url, {
                signal: parsedOptions.signal,
                headers: environment.headers
            });
            if (response.status === 404) {
                throw new CanNotAccessProjectError(`${id} is unshared or does not exist`);
            }
            if (!response.ok) {
                throw new HTTPError(url, response.status);
            }
            const json: unknown = await response.json();
            return json as ProjectMetadata;
        } catch (e) {
            if (e instanceof CanNotAccessProjectError || isAbortError(e)) {
                throw e;
            } else {
                firstError = e;
            }
        }
    }
    throw firstError;
};

const getProjectTitleFromURL = (url: string): string => {
    const match = url.match(/\/([^/]+)\.sb[2|3]?$/);
    if (match) {
        return match[1] ?? '';
    }
    return '';
};

/**
 * Download a project from a direct URL to the project.json or compressed project.
 */
export const downloadProjectFromURL = async (url: string, options?: Options): Promise<DownloadedProject> => {
    const parsedOptions = parseOptions(options);
    let buffer: ArrayBuffer;
    try {
        buffer = await fetchAsArrayBufferWithProgress(url, (progress) => {
            if (parsedOptions.onProgress) {
                parsedOptions.onProgress('project', progress, 1);
            }
        }, parsedOptions.signal);
    } catch (e) {
        if (e instanceof HTTPError && e.status === 404) {
            throw new CanNotAccessProjectError(e.message);
        }
        throw e;
    }
    const project = await downloadProjectFromBuffer(buffer, parsedOptions);
    project.title = getProjectTitleFromURL(url);
    return project;
};

const downloadFromScratchURLWithToken = async (
    id: string,
    baseUrl: string,
    options?: Options
): Promise<DownloadedProject> => {
    const parsedOptions = parseOptions(options);
    if (parsedOptions.onProgress) {
        parsedOptions.onProgress('metadata', 0, 1);
    }
    const meta = await getProjectMetadata(id, parsedOptions);
    if (parsedOptions.onProgress) {
        parsedOptions.onProgress('metadata', 1, 1);
    }
    throwIfAborted(parsedOptions);
    const token = meta.project_token;
    const title = meta.title;
    const tokenPart = token ? `?token=${token}` : '';
    const fullUrl = baseUrl + tokenPart;
    const project = await downloadProjectFromURL(fullUrl, parsedOptions);
    if (title) {
        project.title = title;
    }
    return project;
};

/**
 * Download a project from its Scratch project ID.
 */
export const downloadProjectFromID = (id: string, options?: Options): Promise<DownloadedProject> => downloadFromScratchURLWithToken(
    id,
    `${SCRATCH_PROJECTS_ORIGIN}/${id}`,
    options
);
