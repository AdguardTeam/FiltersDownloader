/**
 * This file is part of AdGuard Browser Extension (https://github.com/AdguardTeam/AdguardBrowserExtension).
 *
 * AdGuard Browser Extension is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * AdGuard Browser Extension is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with AdGuard Browser Extension.  If not, see <http://www.gnu.org/licenses/>.
 */

import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'node:url';

import { isContentTypeSupported, getContentTypeError } from '../common/content-type';
import { FILE_URL_TARGET_REGEXP } from '../common/include-path';
import { type FileDownloadHeaders, type FileDownloadResult } from '../common/types';
import {
    parseUrlCredentials,
    redactErrorCredentials,
    stripKnownUrlCredentials,
} from '../common/url';

/**
 * Result of a prepared HTTP request.
 */
interface RequestResult {
    /**
     * Response of the request.
     */
    response: Response;
}

/**
 * Executes async request.
 *
 * Native `fetch` throws a `TypeError` when a URL contains credentials, so the
 * credentials are removed from the URL and sent in the `Authorization: Basic`
 * header instead.
 *
 * @param url Url.
 * @param method HTTP method.
 *
 * @returns Promise with the response.
 *
 * @throws Error with the original error as `cause` if the request fails.
 */
const executeRequestAsync = async (url: string, method: 'GET' | 'HEAD'): Promise<RequestResult> => {
    const { url: sanitizedUrl, credentials } = parseUrlCredentials(url);
    const headers: Record<string, string> = {
        Pragma: 'no-cache',
    };

    if (credentials) {
        const userinfo = `${credentials.username}:${credentials.password}`;
        headers.Authorization = `Basic ${Buffer.from(userinfo).toString('base64')}`;
    }

    try {
        const response = await fetch(sanitizedUrl, {
            method,
            headers,
        });

        return { response };
    } catch (error) {
        throw new Error(`Failed to request url '${stripKnownUrlCredentials(url)}'`, {
            cause: redactErrorCredentials(error, url),
        });
    }
};

/**
 * Downloads filter rules from external url.
 *
 * @param url Filter file absolute URL.
 * @returns A promise that returns file content and headers when resolved
 * and error if rejected.
 */
const getExternalFile = async (url: string): Promise<FileDownloadResult> => {
    const { response } = await executeRequestAsync(url, 'GET');

    if (response.status !== 200) {
        throw new Error(`Response status for url ${stripKnownUrlCredentials(url)} is invalid: ${response.status}`);
    }

    if (!isContentTypeSupported(response.headers.get('Content-Type'))) {
        throw getContentTypeError();
    }

    let content: string;
    try {
        content = await response.text();
    } catch (error) {
        throw new Error(`Failed to request url '${stripKnownUrlCredentials(url)}'`, {
            cause: redactErrorCredentials(error, url),
        });
    }

    // Capture Last-Modified header
    const headers: FileDownloadHeaders = {};
    const lastModified = response.headers.get('Last-Modified');
    if (lastModified) {
        headers.lastModified = lastModified;
    }

    return {
        content,
        headers: Object.keys(headers).length > 0
            ? headers
            : undefined,
    };
};

/**
 * Converts a local `file:` URL or a filesystem path to a filesystem path.
 *
 * A plain name such as `file:notes.txt` is a relative include, not a `file:`
 * URL, so it keeps the filesystem path behavior.
 *
 * @param url Absolute local `file:` URL or filesystem path.
 *
 * @returns Filesystem path.
 */
const getLocalFilePath = (url: string): string => (
    FILE_URL_TARGET_REGEXP.test(url) ? fileURLToPath(url) : path.resolve(url)
);

/**
 * Get filter rules from the local path.
 *
 * @param url Local path or local `file:` URL.
 * @returns A promise that returns file content and headers when resolved
 * and error if rejected.
 */
const getLocalFile = async (url: string): Promise<FileDownloadResult> => {
    let filePath: string;

    try {
        filePath = getLocalFilePath(url);
    } catch (error) {
        // A `fileURLToPath()` error does not contain the source value, so the
        // message names the URL and the redacted cause keeps the details.
        throw new Error(`Failed to read local file '${stripKnownUrlCredentials(url)}'`, {
            cause: redactErrorCredentials(error, url),
        });
    }

    try {
        const content = await fs.promises.readFile(filePath, 'utf-8');
        return {
            content,
            headers: undefined,
        };
    } catch (error) {
        // The value can be a relative path, so a userinfo component without a
        // scheme is redacted too.
        const sanitizedUrl = stripKnownUrlCredentials(url);
        // The filesystem error contains the path that was read, not the URL,
        // so both forms are replaced. The sanitized path comes from the
        // decoded path, because the URL may percent-encode the userinfo
        // separators.
        const sanitizedFilePath = stripKnownUrlCredentials(filePath);

        throw redactErrorCredentials(error, [
            [filePath, sanitizedFilePath],
            [url, sanitizedUrl],
        ]);
    }
};

/**
 * Fetches only the HTTP response headers for the given URL via a HEAD request.
 *
 * @param url Filter file absolute URL.
 *
 * @returns A promise that resolves with the headers, or undefined if unavailable.
 */
const getExternalFileHeaders = async (url: string): Promise<FileDownloadHeaders | undefined> => {
    try {
        const { response } = await executeRequestAsync(url, 'HEAD');

        if (response.status !== 200) {
            return undefined;
        }

        const lastModified = response.headers.get('Last-Modified');
        if (lastModified) {
            return { lastModified };
        }
    } catch {
        // Silently return undefined if the HEAD request fails.
    }

    return undefined;
};

export {
    getLocalFile,
    getExternalFile,
    getExternalFileHeaders,
};
