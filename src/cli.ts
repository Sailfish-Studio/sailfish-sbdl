#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import * as SBDL from './export-node.ts';
import type {ProgressType} from './downloader.ts';

// Manually wrap at 80 columns
const HELP = `
SBDL: Downloader for Scratch projects

Usage: sbdl [options...] <projects...>

Projects can be:
 - A Scratch project ID eg. '60917032'
 - A Scratch project URL eg. 'https://scratch.mit.edu/projects/60917032/'
 - An arbitrary URL eg. 'https://example.com/project.sb3'
If multiple projects are specified, they will be downloaded sequentially.

Options:
 --help     Shows this screen

Projects will be saved in the current working directory with a file name
based on the detected title of the project.
`;

const printHelp = (): void => {
    console.log(HELP.trim());
};

const extractProjectID = (string: string): string | null => {
    if (/^\d+$/.test(string)) {
        return string;
    }
    const match = string.match(/^https?:\/\/scratch\.mit\.edu\/projects\/(\d+)\/?/);
    if (match) {
        return match[1] ?? null;
    }
    return null;
};

const isURL = (string: string): boolean => string.startsWith('http:') || string.startsWith('https:');

// ANSI escape codes
const ESCAPE = '\u001b[';
const RESET = `${ESCAPE}0m`;
const CLEAR = `${RESET}${ESCAPE}1K\r`;
const BG_WHITE = `${ESCAPE}107m`;
const FG_BLACK = `${ESCAPE}30m`;
const FG_RED = `${ESCAPE}31m`;
const FG_GREEN = `${ESCAPE}32m`;

const clearProgress = (): void => {
    process.stdout.write(CLEAR);
};

const printProgressUpdate = (rawMessage: string, progress: number): void => {
    const width = process.stdout.columns ?? 80;
    const message = rawMessage.substring(0, width).padEnd(width, ' ');
    const filled = message.substring(0, progress * width);
    const unfilled = message.substring(progress * width);
    process.stdout.write(`${CLEAR}${BG_WHITE}${FG_BLACK}${filled}${RESET}${unfilled}`);
};

/**
 * Remove characters that can not reliably be used in file names.
 */
const sanitizeFileName = (name: string): string => name.replace(/[\\/:*?"<>|\0]/g, '_');

const run = async (): Promise<void> => {
    const args = process.argv.slice(2);
    const options = args.filter(i => i.startsWith('-'));
    const projects = args.filter(i => !i.startsWith('-'));

    if (projects.length === 0 || options.includes('--help')) {
        printHelp();
        return;
    }

    for (const project of projects) {
        const onProgress = (type: ProgressType, loaded: number, total: number): void => {
            const progress = loaded / total;
            let message: string;
            if (type === 'metadata') {
                message = 'Downloading project metadata';
            } else if (type === 'project') {
                message = 'Downloading project data';
            } else if (type === 'assets') {
                message = `Downloading assets (${loaded}/${total})`;
            } else if (type === 'compress') {
                message = 'Compressing project';
            } else {
                message = `Unknown progress type: ${String(type)}`;
            }
            printProgressUpdate(message, progress);
        };

        const downloadOptions: SBDL.Options = {
            onProgress
        };

        const id = extractProjectID(project);

        let downloadedProject: SBDL.DownloadedProject;
        if (id) {
            console.log(`Downloading project from ID: ${id}`);
            downloadedProject = await SBDL.downloadProjectFromID(id, downloadOptions);
        } else if (isURL(project)) {
            console.log(`Downloading project from URL: ${project}`);
            downloadedProject = await SBDL.downloadProjectFromURL(project, downloadOptions);
        } else {
            throw new Error(`Don't know how to interpret project: ${project}`);
        }

        let title: string;
        if (id) {
            title = downloadedProject.title ? `${downloadedProject.title} (${id})` : id;
        } else {
            title = downloadedProject.title || 'Project';
        }

        const filename = path.resolve(`${sanitizeFileName(title)}.${downloadedProject.type}`);
        printProgressUpdate(`Saving to ${filename}`, 0);
        await fs.writeFile(filename, new Uint8Array(downloadedProject.arrayBuffer));

        clearProgress();
        console.log(`${FG_GREEN}Saved to: ${filename}${RESET}`);
    }
};

run()
    .then(() => {
        process.exit(0);
    })
    .catch((err: unknown) => {
        console.error(`${RESET}${FG_RED}Something went wrong :(${RESET}`);
        console.error(err);
        process.exit(1);
    });
