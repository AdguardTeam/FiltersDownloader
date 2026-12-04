import {
    ABSOLUTE_URL_REGEXP,
    serializeUrlWithExplicitPort,
} from './url';

/**
 * Scheme used to parse protocol-relative URLs, which `new URL()` cannot parse
 * without a base URL.
 */
const SCHEME_PLACEHOLDER = 'http:';

/**
 * Matches a `file:` URL. A `file:` URL is a local source, even though it is an
 * absolute URL.
 */
export const FILE_URL_REGEXP = /^file:/i;

/**
 * Matches a `file:` URL target with a separator or a drive letter after the
 * scheme. A plain name such as `file:notes.txt` is a relative include.
 */
export const FILE_URL_TARGET_REGEXP = /^file:([/\\]|[a-zA-Z]:)/i;

/**
 * Path segments that mean the current directory, including percent-encoded
 * forms that `new URL()` treats as a dot segment.
 */
const SINGLE_DOT_SEGMENTS = new Set(['.', '%2e']);

/**
 * Path segments that mean the parent directory, including percent-encoded
 * forms that `new URL()` treats as a double-dot segment.
 */
const DOUBLE_DOT_SEGMENTS = new Set(['..', '.%2e', '%2e.', '%2e%2e']);

/**
 * Converts a path segment to `.` or `..` when it is a dot segment, including
 * percent-encoded forms.
 *
 * @param segment Path segment.
 *
 * @returns The normalized dot segment, or the original segment.
 */
const normalizeDotSegment = (segment: string): string => {
    const lowerCaseSegment = segment.toLowerCase();

    if (SINGLE_DOT_SEGMENTS.has(lowerCaseSegment)) {
        return '.';
    }

    if (DOUBLE_DOT_SEGMENTS.has(lowerCaseSegment)) {
        return '..';
    }

    return segment;
};

/**
 * Collapses duplicate slashes in a path.
 *
 * @param path Path to normalize.
 *
 * @returns Path with single slashes.
 */
const collapseSlashes = (path: string): string => path.replace(/\/{2,}/g, '/');

/**
 * Removes the trailing slash from a directory URL path, except for the root
 * path.
 *
 * @param pathname URL path.
 *
 * @returns Directory path without a trailing slash.
 */
const getUrlDirectoryPath = (pathname: string): string => {
    const normalizedPath = collapseSlashes(pathname);

    if (normalizedPath.length > 1 && normalizedPath.endsWith('/')) {
        return normalizedPath.slice(0, -1);
    }

    return normalizedPath;
};

/**
 * Checks whether a URL path points to a file inside a directory.
 *
 * @param targetPath URL path of the include target.
 * @param directoryPath URL path of the directory that contains the parent file.
 *
 * @returns `true` if the target path is inside the directory path.
 */
const isInsideUrlDirectory = (targetPath: string, directoryPath: string): boolean => {
    const directory = getUrlDirectoryPath(directoryPath);
    const target = collapseSlashes(targetPath);

    if (directory === '/') {
        return target !== '/' && target.startsWith('/');
    }

    return target.startsWith(`${directory}/`);
};

/**
 * Resolves an include path against a URL directory and checks that the result
 * stays inside that directory.
 *
 * A leading slash or backslash is ignored, so a root-absolute path resolves
 * inside the directory, as in previous versions and in uBO.
 *
 * @param includePath Path from the include directive.
 * @param filterOrigin Directory URL of the file that contains the directive.
 *
 * @returns The absolute URL to download, or `null` if the target is outside the
 * directory.
 */
const resolveUrlIncludePath = (includePath: string, filterOrigin: string): string | null => {
    // An encoded separator in the path can bypass the containment check if the
    // server decodes the path before it resolves the file. A separator in the
    // query or fragment is not a path separator, so it is allowed.
    const includePathWithoutQueryOrFragment = includePath.replace(/[?#].*$/, '');
    if (/%2f|%5c/i.test(includePathWithoutQueryOrFragment)) {
        return null;
    }

    // Public callers can pass a directory URL with a trailing slash.
    const normalizedOrigin = filterOrigin.replace(/\/+$/, '');
    const isProtocolRelative = normalizedOrigin.startsWith('//');
    const baseHref = isProtocolRelative
        ? `${SCHEME_PLACEHOLDER}${normalizedOrigin}/`
        : `${normalizedOrigin}/`;

    let baseUrl: URL;
    let targetUrl: URL;

    try {
        baseUrl = new URL(baseHref);
        // A leading separator makes the path root-absolute. Ignore it to keep
        // the include inside the directory of the containing file.
        targetUrl = new URL(includePath.replace(/^[\\/]+/, ''), baseUrl);
    } catch {
        return null;
    }

    targetUrl.pathname = collapseSlashes(targetUrl.pathname);

    // An absolute URL can change the origin of the base URL.
    if (targetUrl.origin !== baseUrl.origin) {
        return null;
    }

    if (!isInsideUrlDirectory(targetUrl.pathname, baseUrl.pathname)) {
        return null;
    }

    return isProtocolRelative
        ? serializeUrlWithExplicitPort(targetUrl, normalizedOrigin)
            .slice(SCHEME_PLACEHOLDER.length)
        : targetUrl.href;
};

/**
 * Matches a Windows drive root with a forward slash, for example `C:/`.
 */
const DRIVE_ROOT_PATH_REGEXP = /^[a-zA-Z]:\/$/;

/**
 * Checks whether a path uses only backslash separators.
 *
 * A forward slash anywhere in the path means the join to the origin uses a
 * forward slash, even when the path also contains a backslash. Only a path
 * with a backslash and no forward slash uses a backslash.
 *
 * @param path Local path.
 *
 * @returns `true` if the path uses only backslashes as separators.
 */
export const usesBackslashSeparators = (path: string): boolean => (
    path.includes('\\') && !path.includes('/')
);

/**
 * Checks whether a local path uses Windows separators or a drive prefix.
 *
 * @param path Local path.
 *
 * @returns `true` if the path is a Windows path.
 */
export const isWindowsPath = (path: string): boolean => {
    return /^[a-zA-Z]:(?:[\\/]|$)/.test(path) || usesBackslashSeparators(path);
};

/**
 * Normalizes a local filesystem path.
 *
 * The function converts separators to forward slashes, resolves `.` and `..`
 * segments, collapses duplicate separators, and normalizes percent-encoded dot
 * segments. A path cannot go above its root.
 *
 * @param path Local path.
 *
 * @returns Normalized path with forward slashes.
 */
const normalizeLocalPath = (path: string): string => {
    const withForwardSlashes = collapseSlashes(path.replace(/\\/g, '/'));
    const driveMatch = /^([a-zA-Z]:)(?:\/|$)/.exec(withForwardSlashes);
    const hasDrive = driveMatch !== null;
    const isRooted = withForwardSlashes.startsWith('/');

    let rest = withForwardSlashes;

    if (hasDrive) {
        rest = withForwardSlashes.slice(2);
    } else if (isRooted) {
        rest = withForwardSlashes.slice(1);
    }

    const segments: string[] = [];
    const parts = rest.split('/');

    for (let i = 0; i < parts.length; i += 1) {
        const segment = normalizeDotSegment(parts[i]);

        if (segment === '' || segment === '.') {
            continue;
        }

        if (segment === '..') {
            if (segments.length > 0 && segments[segments.length - 1] !== '..') {
                segments.pop();
            } else if (!isRooted && !hasDrive) {
                segments.push('..');
            }

            continue;
        }

        segments.push(parts[i]);
    }

    const normalizedPath = segments.join('/');

    if (driveMatch) {
        return `${driveMatch[1]}/${normalizedPath}`;
    }

    if (isRooted) {
        return `/${normalizedPath}`;
    }

    return normalizedPath;
};

/**
 * Removes trailing slashes from a normalized local path, except for the POSIX
 * root and a Windows drive root.
 *
 * @param path Normalized local path.
 *
 * @returns Path without trailing slashes.
 */
const stripTrailingSlashes = (path: string): string => {
    let result = path;

    while (result.length > 1 && result.endsWith('/') && !DRIVE_ROOT_PATH_REGEXP.test(result)) {
        result = result.slice(0, -1);
    }

    return result;
};

/**
 * Checks whether a normalized local path is absolute.
 *
 * @param path Normalized local path.
 *
 * @returns `true` if the path starts with a slash or a drive prefix.
 */
const isAbsoluteLocalPath = (path: string): boolean => {
    return path.startsWith('/') || /^[a-zA-Z]:\//.test(path);
};

/**
 * Checks whether a relative target path points to a file inside a relative
 * directory.
 *
 * The comparison is segment-based, because a relative directory can start with
 * `..` segments and a plain string prefix would accept an escaping target such
 * as `../../file` for the directory `..`.
 *
 * @param targetPath Normalized relative target path.
 * @param directoryPath Normalized relative directory path. An empty string
 * means the current directory.
 *
 * @returns `true` if the target path is inside the directory path.
 */
const isInsideRelativeDirectory = (
    targetPath: string,
    directoryPath: string,
): boolean => {
    if (isAbsoluteLocalPath(targetPath)) {
        return false;
    }

    const targetSegments = targetPath.split('/');
    const directorySegments = directoryPath === '' ? [] : directoryPath.split('/');

    if (targetSegments.length <= directorySegments.length) {
        return false;
    }

    for (let i = 0; i < directorySegments.length; i += 1) {
        if (targetSegments[i] !== directorySegments[i]) {
            return false;
        }
    }

    // An extra leading `..` segment means that the target escapes the
    // directory through its parent.
    return targetSegments[directorySegments.length] !== '..';
};

/**
 * Checks whether a normalized local path points to a file inside a directory.
 *
 * @param targetPath Normalized path of the include target.
 * @param directoryPath Normalized path of the directory that contains the
 * parent file.
 * @param caseInsensitive Whether to compare the paths case-insensitively.
 *
 * @returns `true` if the target path is inside the directory path.
 */
const isInsideLocalDirectory = (
    targetPath: string,
    directoryPath: string,
    caseInsensitive: boolean,
): boolean => {
    const target = stripTrailingSlashes(targetPath);
    const directory = stripTrailingSlashes(directoryPath);
    const comparableTarget = caseInsensitive ? target.toLowerCase() : target;
    const comparableDirectory = caseInsensitive ? directory.toLowerCase() : directory;

    if (comparableDirectory === '/') {
        return comparableTarget !== '/' && comparableTarget.startsWith('/');
    }

    if (!isAbsoluteLocalPath(comparableDirectory)) {
        return isInsideRelativeDirectory(comparableTarget, comparableDirectory);
    }

    const directoryPrefix = comparableDirectory.endsWith('/')
        ? comparableDirectory
        : `${comparableDirectory}/`;

    return comparableTarget !== comparableDirectory && comparableTarget.startsWith(directoryPrefix);
};

/**
 * Returns a path relative to a directory.
 *
 * @param targetPath Normalized path of the include target.
 * @param directoryPath Normalized path of the directory that contains the
 * parent file.
 *
 * @returns Relative path with forward slashes.
 */
const getRelativeLocalPath = (targetPath: string, directoryPath: string): string => {
    const target = stripTrailingSlashes(targetPath);
    const directory = stripTrailingSlashes(directoryPath);

    if (directory === '') {
        return target;
    }

    if (directory === '/') {
        return target.slice(1);
    }

    if (directory.endsWith('/')) {
        return target.slice(directory.length);
    }

    return target.slice(directory.length + 1);
};

/**
 * Applies the separators used to join an include path to the filter origin.
 *
 * A path that uses only backslashes is a Windows path, so the relative path
 * uses backslashes too. A path with a forward slash keeps them, even when a
 * POSIX directory name contains a backslash, because the origin joiner uses a
 * forward slash for it.
 *
 * @param relativePath Relative path with forward slashes.
 * @param filterOrigin Directory of the file that contains the directive.
 *
 * @returns Relative path with the separators used to join it to the origin.
 */
const applyOriginSeparators = (relativePath: string, filterOrigin: string): string => {
    return usesBackslashSeparators(filterOrigin)
        ? relativePath.replace(/\//g, '\\')
        : relativePath;
};

/**
 * Resolves an include path against a local directory and checks that the
 * result stays inside that directory.
 *
 * A root-absolute path means a path inside the filter directory for local
 * sources. A `file:` URL is a local source, so its include path is returned
 * without the `file:` prefix. The returned path is relative to the directory
 * and uses forward slashes. A `file:` origin passes it to the URL encoder,
 * and a plain local origin converts the separators with
 * {@link applyOriginSeparators} before the local file loader reads the path.
 *
 * @param includePath Path from the include directive.
 * @param filterOrigin Directory of the file that contains the directive.
 *
 * @returns The relative path to download, or `null` if the target is outside
 * the directory.
 */
const resolveLocalIncludePath = (includePath: string, filterOrigin: string): string | null => {
    const directory = normalizeLocalPath(filterOrigin);
    const normalizedIncludePath = /^[\\/]/.test(includePath)
        ? includePath.replace(/^[\\/]+/, '')
        : includePath;
    const target = directory === ''
        ? normalizeLocalPath(normalizedIncludePath)
        : normalizeLocalPath(`${directory}/${normalizedIncludePath}`);

    if (!isInsideLocalDirectory(target, directory, isWindowsPath(filterOrigin))) {
        return null;
    }

    return getRelativeLocalPath(target, directory);
};

/**
 * Decodes a percent-encoded path from a `file:` URL.
 *
 * @param pathname Encoded path.
 *
 * @returns Decoded path, or `null` if the encoding is malformed.
 */
const decodeFileUrlPath = (pathname: string): string | null => {
    try {
        return decodeURIComponent(pathname);
    } catch {
        return null;
    }
};

/**
 * Encodes a relative path segment for use in a URL path.
 *
 * `encodeURI()` keeps path characters such as `:`, `@`, and `&` readable, but
 * it also keeps `#` and `?`, which would end the path. They are encoded
 * explicitly, and `%` is encoded by `encodeURI()`, so the loader decodes the
 * value exactly once.
 *
 * @param segment Path segment.
 *
 * @returns Encoded path segment.
 */
const encodePathSegment = (segment: string): string => encodeURI(segment)
    .replace(/#/g, '%23')
    .replace(/\?/g, '%3F');

/**
 * Encodes a relative path for use as a URL path.
 *
 * Each segment is encoded separately, so separators stay separators and
 * characters such as `#`, `?`, and `%` stay path data.
 *
 * @param relativePath Relative path with forward slashes.
 *
 * @returns Percent-encoded relative path.
 */
const encodeRelativePath = (relativePath: string): string => relativePath
    .split('/')
    .map((segment) => encodePathSegment(segment))
    .join('/');

/**
 * Resolves an absolute `file:` include URL against a `file:` origin and checks
 * that the result stays inside that directory.
 *
 * The function percent-decodes both paths and normalizes them before the
 * containment check, so an encoded dot segment or separator cannot escape the
 * directory. A target host that differs from the origin host points outside
 * the directory. The URL parser normalizes `localhost` to an empty host, so a
 * plain hostname comparison covers every local pair.
 *
 * @param includePath Absolute `file:` URL from the include directive.
 * @param filterOrigin Directory URL of the file that contains the directive.
 *
 * @returns The relative path to download, or `null` if the target is outside
 * the directory.
 */
const resolveFileUrlIncludePath = (includePath: string, filterOrigin: string): string | null => {
    let originUrl: URL;
    let targetUrl: URL;

    try {
        originUrl = new URL(filterOrigin);
        targetUrl = new URL(includePath);
    } catch {
        return null;
    }

    // Both values are `file:` URLs: the caller checks the target against
    // `FILE_URL_TARGET_REGEXP` and the origin against `FILE_URL_REGEXP`.
    if (targetUrl.hostname !== originUrl.hostname) {
        return null;
    }

    const decodedOriginPath = decodeFileUrlPath(originUrl.pathname);
    const decodedTargetPath = decodeFileUrlPath(targetUrl.pathname);

    if (decodedOriginPath === null || decodedTargetPath === null) {
        return null;
    }

    const directory = normalizeLocalPath(decodedOriginPath);
    const target = normalizeLocalPath(decodedTargetPath);
    // A `file:` URL with a drive prefix is a Windows path, where the file
    // system is usually case-insensitive.
    const caseInsensitive = /^\/[a-zA-Z]:\//.test(directory);

    if (!isInsideLocalDirectory(target, directory, caseInsensitive)) {
        return null;
    }

    const relativePath = getRelativeLocalPath(target, directory);
    // The caller inserts the result into a URL, so encode each segment and
    // keep characters such as `#`, `?`, and `%` as path data. A URL path uses
    // forward slashes even when the origin is a Windows path, so the origin
    // separators do not apply here.
    return encodeRelativePath(relativePath);
};

/**
 * Matches the server name of a UNC path, for example `server` in
 * `\\server\share\filters`.
 */
const UNC_PATH_SERVER_REGEXP = /^\\\\+([^\\/]+)(?:[\\/]|$)/;

/**
 * Returns the server name of a UNC path.
 *
 * @param path Local path.
 *
 * @returns Lowercased server name, or undefined if the path is not a UNC path.
 */
const getUncServerName = (path: string): string | undefined => {
    const match = UNC_PATH_SERVER_REGEXP.exec(path);

    return match?.[1].toLowerCase();
};

/**
 * Resolves an absolute `file:` include URL against a Windows local path origin.
 *
 * A plain Windows source path is not a URL, so it cannot go through
 * {@link resolveFileUrlIncludePath}. The file URL path is decoded and compared
 * with the source directory as a local path instead. A `file:` URL on the
 * server of a UNC origin continues the share of the origin, so an absolute
 * include inside the share resolves. The result is a local relative path with
 * the separators of the origin, not a URL path.
 *
 * @param includePath Absolute `file:` URL from the include directive.
 * @param filterOrigin Windows local directory of the file that contains the directive.
 *
 * @returns The relative path to download, or `null` if the target is outside
 * the directory.
 */
const resolveFileUrlIncludePathForLocalOrigin = (
    includePath: string,
    filterOrigin: string,
): string | null => {
    let targetUrl: URL;

    try {
        targetUrl = new URL(includePath);
    } catch {
        return null;
    }

    // A `file:` URL with no host points to the local file system. A host is
    // the server of a UNC origin, and the share path continues the origin.
    const uncServerName = getUncServerName(filterOrigin);

    if (targetUrl.hostname !== '' && (
        uncServerName === undefined
        || targetUrl.hostname.toLowerCase() !== uncServerName
    )) {
        return null;
    }

    const decodedTargetPath = decodeFileUrlPath(targetUrl.pathname);

    if (decodedTargetPath === null) {
        return null;
    }

    // A `file:` URL pathname starts with a slash before a drive letter.
    // A file URL on the server of a UNC origin starts with the share path.
    const localTargetPath = targetUrl.hostname === ''
        ? decodedTargetPath.replace(/^\/([a-zA-Z]:\/)/, '$1')
        : `\\\\${targetUrl.hostname}${decodedTargetPath}`;
    const directory = normalizeLocalPath(filterOrigin);
    const target = normalizeLocalPath(localTargetPath);

    if (!isInsideLocalDirectory(target, directory, isWindowsPath(filterOrigin))) {
        return null;
    }

    return applyOriginSeparators(getRelativeLocalPath(target, directory), filterOrigin);
};

/**
 * Resolves a relative include against a `file:` origin and checks that the
 * result stays inside that directory.
 *
 * The result is a relative URL path that the caller appends to the origin. A
 * relative path in a `file:` URL is percent-encoded, so the local loader
 * decodes it exactly once and keeps characters such as `#`, `?`, and `%` as
 * part of the file name.
 *
 * @param includePath Relative path from the include directive.
 * @param filterOrigin Directory URL of the file that contains the directive.
 *
 * @returns Encoded relative path to download, or `null` if the target is
 * outside the directory.
 */
const resolveFileRelativeIncludePath = (
    includePath: string,
    filterOrigin: string,
): string | null => {
    const relativePath = resolveLocalIncludePath(includePath, filterOrigin);

    if (relativePath === null) {
        return null;
    }

    return encodeRelativePath(relativePath);
};

/**
 * Resolves an `!#include` path against the directory of the file that contains
 * the directive.
 *
 * The target must stay inside that directory. The function returns `null` for
 * a target outside the directory, including any path that escapes it with
 * `..`. The caller must ignore such an include.
 *
 * A `file:` filter origin is a local source, so the result is a relative URL
 * path. Both an absolute `file:` target and a relative target are encoded
 * segment by segment, so the caller can append the result to the origin URL.
 * An absolute `file:` target is valid against a `file:` origin or a Windows
 * local path origin, and the result stays inside the directory. A `file:`
 * target with any other origin is outside the local directory, so the function
 * returns `null` for it.
 *
 * A URL origin returns an absolute URL. A URL origin also accepts an absolute
 * target and keeps it only when it stays on the same origin inside the
 * directory.
 *
 * @param includePath Path from the include directive.
 * @param filterOrigin Directory of the file that contains the directive.
 *
 * @returns The path or URL to download, or `null` if the target is outside the
 * directory.
 */
export const resolveIncludePath = (includePath: string, filterOrigin: string): string | null => {
    if (FILE_URL_TARGET_REGEXP.test(includePath)) {
        // A `file:` target is a local source. The containment check needs the
        // local directory of the origin, so any other origin rejects it.
        if (FILE_URL_REGEXP.test(filterOrigin)) {
            return resolveFileUrlIncludePath(includePath, filterOrigin);
        }

        if (isWindowsPath(filterOrigin)) {
            return resolveFileUrlIncludePathForLocalOrigin(includePath, filterOrigin);
        }

        return null;
    }

    if (FILE_URL_REGEXP.test(filterOrigin)) {
        return resolveFileRelativeIncludePath(includePath, filterOrigin);
    }

    if (ABSOLUTE_URL_REGEXP.test(filterOrigin)) {
        return resolveUrlIncludePath(includePath, filterOrigin);
    }

    const localPath = resolveLocalIncludePath(includePath, filterOrigin);

    if (localPath === null) {
        return null;
    }

    return applyOriginSeparators(localPath, filterOrigin);
};
