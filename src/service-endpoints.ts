/**
 * All external service endpoints in one place.
 *
 * @why 上游把域名散落在 downloader / cli / 页面里，切换服务端要全局搜索，很容易漏。
 * 集中到这里之后，部署侧只要设置对应的 `VITE_SAILFISH_*` 环境变量即可，业务代码里
 * 不再出现硬编码域名。
 *
 * @constraint Scratch 官方 API / 资产服务器是下载器的数据源，无法替换；项目元数据
 * （token + 标题）在浏览器里受 CORS 限制，暂时仍经上游中转服务，自有服务就绪后改这里。
 */

interface SailfishImportMeta {
    env?: Record<string, string | undefined>;
}

const env: Record<string, string | undefined> =
    (import.meta as ImportMeta & SailfishImportMeta).env ?? {};

const pick = (key: string, fallback: string): string => env[key] || fallback;

/** The Sailfish Studio organization on GitHub. */
export const ORG_GITHUB_URL = 'https://github.com/Sailfish-Studio';

/** Our own documentation site (fallback: the org on GitHub). */
export const DOCS_ORIGIN = pick('VITE_SAILFISH_DOCS_ORIGIN', ORG_GITHUB_URL);

/** Scratch project metadata API (used directly when CORS permits, eg. in Node.js). */
export const SCRATCH_API_ORIGIN = 'https://api.scratch.mit.edu';

/** Scratch project data origin. */
export const SCRATCH_PROJECTS_ORIGIN = 'https://projects.scratch.mit.edu';

/** Scratch asset origin. */
export const SCRATCH_ASSETS_ORIGIN = 'https://assets.scratch.mit.edu';

/** Default asset host; `$id` is replaced with the asset's md5ext. */
export const DEFAULT_ASSET_HOST = `${SCRATCH_ASSETS_ORIGIN}/internalapi/asset/$id/get/`;

/**
 * Project metadata relay used in browsers, where the Scratch API does not allow
 * direct cross-origin requests.
 */
export const PROJECT_META_ORIGIN = pick(
    'VITE_SAILFISH_PROJECT_META_ORIGIN',
    'https://trampoline.turbowarp.org'
);

export const PROJECT_META_FALLBACK_ORIGIN = pick(
    'VITE_SAILFISH_PROJECT_META_FALLBACK_ORIGIN',
    'https://trampoline.turbowarp.xyz'
);

/** Documentation about unshared projects. */
export const UNSHARED_PROJECTS_DOCS_URL = `${DOCS_ORIGIN}/unshared-projects`;
