# @sailfish/sbdl

Website, JavaScript library, and CLI to download projects from Scratch. Supports Scratch 1
(`.sb`), Scratch 2 (`.sb2`), and Scratch 3 (`.sb3`).

The package is published as TypeScript source: the API entry points under `src/` are consumed
directly by Node.js (>= 22, native type stripping) and by bundlers, so there is no
pre-built library step. The only build outputs are the demo website and the optional
single-file browser bundle.

## Development

```bash
git clone https://github.com/Sailfish-Studio/sailfish-sbdl.git
cd sailfish-sbdl
bun install
# For development
bun run dev
# Run tests (network tests need a decent internet connection)
bun run test
# Type-check
bun run typecheck
# For production (website in `dist`, standalone bundle in `lib`)
bun run build
bun run preview
```

## CLI

A simple CLI that is primarily intended as an example of how to use the API, but may be
useful on its own. Requires Node.js 22 or later.

Install it from npm:

```bash
npm install --global @sailfish/sbdl
```

Use project IDs, project URLs, or other URLs to download projects. If multiple projects are
specified, they will be downloaded sequentially.

```bash
sbdl 60917032
sbdl https://scratch.mit.edu/projects/60917032/
sbdl https://example.com/example.sb3
```

## API

The JavaScript API works in Node.js and in browsers.

```js
import * as SBDL from '@sailfish/sbdl';
```

### Simple usage

```js
// All options are optional.
// If you don't need to set any options, you can simply not provide it to the download methods.
const options = {
  // May be called periodically with progress updates.
  onProgress: (type, loaded, total) => {
    // type is 'metadata', 'project', 'assets', or 'compress'
    console.log(type, loaded / total);
  }
};

// Download using any of these methods. These return a Promise that eventually resolves or rejects.
// They all return the same type of object documented further below.

// If you have a Scratch project ID:
// (SBDL will get a project token for you so you don't need to worry)
const project = await SBDL.downloadProjectFromID('60917032', options);

// If you have a direct URL to download the project.json or compressed project:
// Non-direct links such as https://scratch.mit.edu/projects/104 won't work (use downloadProjectFromID instead)
const project = await SBDL.downloadProjectFromURL('https://example.com/example.sb3', options);

// If you already downloaded the project.json or compressed project and need the rest of the assets:
const project = await SBDL.downloadProjectFromJSON(fs.readFileSync('project.json', 'utf-8'), options);
const project = await SBDL.downloadProjectFromBuffer(fs.readFileSync('project.json'), options);

// The output:
// type is 'sb', 'sb2', or 'sb3'
const type = project.type;
// arrayBuffer is an ArrayBuffer of the compressed project data in the format given by type.
const arrayBuffer = project.arrayBuffer;
// For projects shared on Scratch and downloaded from an ID, this will be the project title on Scratch if
// the project is shared. For projects loaded from a URL, this will be inferred based on the project's URL.
// If the title couldn't be found, this will be an empty string. It is your job to handle that and default to
// something else such as the project's ID if necessary.
const title = project.title;
```

### Compression

Projects are compressed in a way that is fully deterministic and reproducible -- the same
project should always output the exact same set of bytes. Most people will want the default
settings.

```js
const options = {
  // The date to use as the "last modified" time for the files inside generated projects.
  // Defaults to a constant date in the past (Fri, 31 Dec 2021 00:00:00 GMT) so that generated
  // projects are deterministic and reproducible. Must be a `Date` object.
  date: new Date(),

  // Whether to compress generated projects.
  compress: true
};
```

### Aborting

```js
const abortController = new AbortController();
const options = {
  // An AbortSignal that, when aborted, stops the project download.
  signal: abortController.signal
};

SBDL.downloadProjectFromID('60917032', options)
  .then((project) => {
    // ...
  })
  .catch((error) => {
    if (error && error.name === 'AbortError') {
      // Aborted...
    } else {
      // Some other error...
    }
  });

setTimeout(() => {
  abortController.abort();
}, 1000);
```

### Fetching metadata

```js
// This fetches the project's metadata from the Scratch API.
// Returned promise rejects when the project is unshared.
const metadata = await SBDL.getProjectMetadata('60917032');
```

### Scratch forks

`@sailfish/sbdl` is compatible with most Scratch forks. It only parses projects to find out
what costumes and sounds it needs to download, so things like new blocks won't cause problems.
There is an option to configure where it will fetch assets from.

```js
const options = {
  // $id is replaced with the asset ID (md5ext) eg. "188325c56b79ff3cd58497c970ba87a6.svg"
  assetHost: 'https://assets.example.com/$id'
};

const project = await SBDL.downloadProjectFromURL('https://projects.example.com/project.sb3', options);
```

### Reading and modifying project.json

```js
const options = {
  // Allows you to read or overwrite project.json.
  // This will be called at the end of the download.
  // If this callback returns an object, the object will replace the project's project.json.
  // You may return a Promise, in which case the downloader will wait for your promise to resolve.
  // type is either 'sb2' or 'sb3'
  processJSON: (type, projectData) => {
    console.log(type, projectData);
    if (type === 'sb3') {
      return doSomething(projectData);
    }
  }
};
```

### Service endpoints

All external URLs (Scratch API, project and asset hosts, metadata relay) live in
`src/service-endpoints.ts`. Deployments can override the Sailfish-controlled endpoints with
`VITE_SAILFISH_*` environment variables; business code never hardcodes a domain.

## Unshared projects

Unshared projects are no longer accessible due to Scratch API changes. More information:
<https://github.com/Sailfish-Studio/sailfish-docs>

## Legacy version of projects

Previous versions of this downloader allowed you to download "legacy" versions of projects,
but Scratch disabled this API in August 2023.

## Privacy

In Node.js, by default `@sailfish/sbdl` only talks directly to the Scratch API:
`api.scratch.mit.edu`, `projects.scratch.mit.edu`, and `assets.scratch.mit.edu`.

In browsers, in order to access the project token and title, it may send the project ID to a
metadata relay service. The ID may be recorded for up to 24 hours for caching purposes only.
