import { Readable } from 'stream';
import fs from 'fs/promises';
import nodePath from 'path';
import { pathToFileURL } from 'node:url';

import {
    afterAll,
    afterEach,
    beforeAll,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import nock from 'nock';

import { getExternalFile, getExternalFileHeaders, getLocalFile } from '../../src/node/file-download-wrapper';
import { getErrorChainText } from '../helpers/get-error-chain-text';
import { MALFORMED_PASSWORD_CASES } from '../helpers/malformed-password-cases';
import { withTempDirectory } from '../helpers/with-temp-directory';

const TEST_HOST = 'http://example.org';
const TEST_PATH = '/filter.txt';
const TEST_URL = `${TEST_HOST}${TEST_PATH}`;
const CREDENTIALS_URL = `http://user:password@example.org${TEST_PATH}`;
const FILTER_CONTENT = '||example.com^';
const LAST_MODIFIED = 'Wed, 2 Jan 2026 07:28:00 GMT';

/**
 * Builds the value of the `Authorization` header for the given credentials.
 *
 * @param userinfo Decoded `username:password` pair.
 *
 * @returns Value of the `Authorization: Basic` header.
 */
const basicAuth = (userinfo: string): string => `Basic ${Buffer.from(userinfo).toString('base64')}`;

const CREDENTIALS_CASES = [
    {
        name: 'plain credentials',
        url: CREDENTIALS_URL,
        authorization: basicAuth('user:password'),
    },
    {
        name: 'percent-encoded credentials',
        url: `http://user%40name:p%40ss@example.org${TEST_PATH}`,
        authorization: basicAuth('user@name:p@ss'),
    },
    {
        name: 'malformed percent-encoding',
        url: `http://user%zz:password@example.org${TEST_PATH}`,
        authorization: basicAuth('user%zz:password'),
    },
    {
        name: 'a literal percent sign in the password',
        url: `http://user:50% off@example.org${TEST_PATH}`,
        authorization: basicAuth('user:50% off'),
    },
    {
        name: 'a literal percent sign in the username',
        url: `http://p%ss^word:password@example.org${TEST_PATH}`,
        authorization: basicAuth('p%ss^word:password'),
    },
    {
        name: 'a question mark in the password',
        url: `http://user:pa?ss@example.org${TEST_PATH}`,
        authorization: basicAuth('user:pa?ss'),
    },
    {
        name: 'a hash in the password',
        url: `http://user:pa#ss@example.org${TEST_PATH}`,
        authorization: basicAuth('user:pa#ss'),
    },
    {
        name: 'a space in the password',
        url: `http://user:pa ss@example.org${TEST_PATH}`,
        authorization: basicAuth('user:pa ss'),
    },
    {
        name: 'a space in the username',
        url: `http://user name:password@example.org${TEST_PATH}`,
        authorization: basicAuth('user name:password'),
    },
];

describe('Node file download wrapper', () => {
    beforeAll(() => {
        nock.disableNetConnect();
    });

    afterAll(() => {
        nock.enableNetConnect();
    });

    afterEach(() => {
        nock.cleanAll();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    describe('getExternalFile', () => {
        it('returns content and Last-Modified header', async () => {
            nock(TEST_HOST)
                .get(TEST_PATH)
                .reply(200, FILTER_CONTENT, {
                    'Content-Type': 'text/plain',
                    'Last-Modified': LAST_MODIFIED,
                });

            const result = await getExternalFile(TEST_URL);

            expect(result).toEqual({
                content: FILTER_CONTENT,
                headers: { lastModified: LAST_MODIFIED },
            });
        });

        it('returns JSON-like content as a string', async () => {
            nock(TEST_HOST)
                .get(TEST_PATH)
                .reply(200, '[1, 2]', { 'Content-Type': 'text/plain' });

            const result = await getExternalFile(TEST_URL);

            expect(result.content).toBe('[1, 2]');
        });

        it.each(CREDENTIALS_CASES)('sends $name in the Authorization header', async ({
            url,
            authorization,
        }) => {
            let requestPath = '';
            const scope = nock(TEST_HOST)
                .get(TEST_PATH)
                .matchHeader('Authorization', authorization)
                .reply(function reply(this: nock.ReplyFnContext): nock.ReplyFnResult {
                    requestPath = this.req.path;
                    return [200, FILTER_CONTENT, { 'Content-Type': 'text/plain' }];
                });

            const result = await getExternalFile(url);

            expect(result.content).toBe(FILTER_CONTENT);
            expect(requestPath).toBe(TEST_PATH);
            expect(scope.isDone()).toBe(true);
        });

        it.each([
            {
                name: 'a hash at the start of the password',
                url: 'http://admin:#Secret1@example.org/list.txt',
                path: '/list.txt',
                authorization: basicAuth('admin:#Secret1'),
            },
            {
                name: 'a question mark at the start of the password',
                url: 'http://admin:?Secret1@example.org/list.txt',
                path: '/list.txt',
                authorization: basicAuth('admin:?Secret1'),
            },
        ])('sends $name to the sanitized URL with Basic auth', async ({
            url,
            path,
            authorization,
        }) => {
            const scope = nock(TEST_HOST)
                .get(path)
                .matchHeader('Authorization', authorization)
                .reply(200, FILTER_CONTENT, { 'Content-Type': 'text/plain' });

            const result = await getExternalFile(url);

            expect(result.content).toBe(FILTER_CONTENT);
            expect(scope.isDone()).toBe(true);
        });

        it('does not send credentials when a backslash ends the authority', async () => {
            let requestHeaders: Record<string, string> = {};
            const scope = nock(TEST_HOST)
                .get('/@evil.example/filter.txt')
                .reply(function reply(this: nock.ReplyFnContext): nock.ReplyFnResult {
                    requestHeaders = this.req.headers;
                    return [200, FILTER_CONTENT, { 'Content-Type': 'text/plain' }];
                });

            // For http(s) the backslash ends the authority, so `example.org` is
            // the host, not userinfo, and the request must go to it.
            await getExternalFile('http://example.org\\@evil.example/filter.txt');

            expect(requestHeaders.authorization).toBeUndefined();
            expect(scope.isDone()).toBe(true);
        });

        it('does not leak credentials when the URL cannot be parsed', async () => {
            const error = await getExternalFile('//user:password@example.org/filter.txt')
                .catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message)
                .toBe("Failed to request url '//example.org/filter.txt'");
            expect((error as Error).message).not.toContain('password');
        });

        it.each([
            {
                name: 'one slash after the scheme',
                url: 'https:/user:secret@example.org/filter.txt',
                leaked: 'secret',
            },
            {
                name: 'no slashes after the scheme',
                url: 'https:user:secret@example.org/filter.txt',
                leaked: 'secret',
            },
            {
                name: 'backslashes after the scheme',
                url: 'https:\\user:secret@example.org\\filter.txt',
                leaked: 'secret',
            },
            {
                name: 'three slashes after the scheme',
                url: 'https:///user:secret@example.org/filter.txt',
                leaked: 'secret',
            },
            {
                name: 'a question mark in the password',
                url: 'https://user:pa?ss@example.org/filter.txt',
                leaked: 'pa?ss',
            },
            {
                name: 'a hash in the password',
                url: 'https://user:pa#ss@example.org/filter.txt',
                leaked: 'pa#ss',
            },
            {
                name: 'a space in the password',
                url: 'https://user:pa ss@example.org/filter.txt',
                leaked: 'pa ss',
            },
            {
                name: 'a space in the username',
                url: 'https://user name:secret@example.org/filter.txt',
                leaked: 'secret',
            },
        ])('does not leak credentials from any URL form with $name', async ({ url, leaked }) => {
            const fetchMock = vi.fn().mockRejectedValue(
                new TypeError(`Request cannot be constructed from a URL that includes credentials: ${url}`),
            );
            vi.stubGlobal('fetch', fetchMock);

            const error = await getExternalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain(leaked);
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(new URL(fetchMock.mock.calls[0][0] as string).href)
                .toBe('https://example.org/filter.txt');
        });

        it.each([
            'https://admin:2024#Secret1@example.org/filter.txt',
            'https://admin:2024?Secret1@example.org/filter.txt',
        ])('does not leak a password that starts with digits and contains ? or #: %s', async (url) => {
            const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
            vi.stubGlobal('fetch', fetchMock);

            const error = await getExternalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('Secret1');
            expect(getErrorChainText(error)).toContain('https://example.org/filter.txt');
            // The parser leaves this value unchanged, so the request target is
            // the original URL. Only the display text is redacted.
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(fetchMock.mock.calls[0][0]).toBe(url);
        });

        it.each([
            'http://example.org:?token=a@b',
            'https://example.org:?email=user@example.com',
            'http://example.org:#x@y.z/p',
        ])('does not treat a valid url with an empty port as credentials: %s', async (url) => {
            const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
            vi.stubGlobal('fetch', fetchMock);

            const error = await getExternalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(fetchMock).toHaveBeenCalledTimes(1);

            const [requestUrl, requestOptions] = fetchMock.mock.calls[0] as [string, RequestInit];
            expect(requestUrl).toBe(url);
            expect(requestOptions.headers).toEqual({ Pragma: 'no-cache' });
        });

        it('sends credentials to a single-label host with a hash at the start of the password', async () => {
            const scope = nock('http://fileserver')
                .get('/list.txt')
                .matchHeader('Authorization', basicAuth('user:#pw'))
                .reply(200, FILTER_CONTENT, { 'Content-Type': 'text/plain' });

            const result = await getExternalFile('http://user:#pw@fileserver/list.txt');

            expect(result.content).toBe(FILTER_CONTENT);
            expect(scope.isDone()).toBe(true);
        });

        it('sends credentials to a single-label host with a query after a hash password', async () => {
            const scope = nock('http://fileserver')
                .get('/')
                .query({ format: 'adblock' })
                .matchHeader('Authorization', basicAuth('user:#Secret1'))
                .reply(200, FILTER_CONTENT, { 'Content-Type': 'text/plain' });

            const result = await getExternalFile('http://user:#Secret1@fileserver?format=adblock');

            expect(result.content).toBe(FILTER_CONTENT);
            expect(scope.isDone()).toBe(true);
        });

        it('downloads an https URL with credentials and sends Basic auth', async () => {
            const scope = nock('https://example.org')
                .get(TEST_PATH)
                .matchHeader('Authorization', basicAuth('user:password'))
                .reply(200, FILTER_CONTENT, { 'Content-Type': 'text/plain' });

            const result = await getExternalFile('https://user:password@example.org/filter.txt');

            expect(result.content).toBe(FILTER_CONTENT);
            expect(scope.isDone()).toBe(true);
        });

        it('does not leak credentials when a local path contains a URL', async () => {
            const error = await getLocalFile('/tmp/https:/user:secret@example.org/filter.txt')
                .catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('secret');
            expect((error as Error & { path?: string }).path).not.toContain('secret');
        });

        it('does not send the Authorization header when the URL has no credentials', async () => {
            let requestHeaders: Record<string, string> = {};

            nock(TEST_HOST)
                .get(TEST_PATH)
                .reply(function reply(this: nock.ReplyFnContext): nock.ReplyFnResult {
                    requestHeaders = this.req.headers;
                    return [200, FILTER_CONTENT, { 'Content-Type': 'text/plain' }];
                });

            await getExternalFile(TEST_URL);

            expect(requestHeaders.authorization).toBeUndefined();
        });

        it('sends the Pragma: no-cache header', async () => {
            const scope = nock(TEST_HOST)
                .get(TEST_PATH)
                .matchHeader('Pragma', 'no-cache')
                .reply(200, FILTER_CONTENT, { 'Content-Type': 'text/plain' });

            await getExternalFile(TEST_URL);

            expect(scope.isDone()).toBe(true);
        });

        it('rejects on a non-200 status', async () => {
            nock(TEST_HOST)
                .get(TEST_PATH)
                .reply(500, 'error', { 'Content-Type': 'text/plain' });

            await expect(getExternalFile(TEST_URL))
                .rejects.toThrow(`Response status for url ${TEST_URL} is invalid: 500`);
        });

        it('does not include credentials in the error message', async () => {
            nock(TEST_HOST)
                .get(TEST_PATH)
                .reply(500, 'error', { 'Content-Type': 'text/plain' });

            await expect(getExternalFile(CREDENTIALS_URL))
                .rejects.toThrow(`Response status for url ${TEST_URL} is invalid: 500`);
        });

        it('rejects on an unsupported content type', async () => {
            nock(TEST_HOST)
                .get(TEST_PATH)
                .reply(200, '{}', { 'Content-Type': 'application/json' });

            await expect(getExternalFile(TEST_URL))
                .rejects.toThrow('Response content type should be one of');
        });

        it('rejects with the original error as cause when the request fails', async () => {
            nock(TEST_HOST)
                .get(TEST_PATH)
                .replyWithError('connection refused');

            const error = await getExternalFile(TEST_URL).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toBe(`Failed to request url '${TEST_URL}'`);
            expect((error as Error).cause).toBeDefined();
        });

        it.each([
            { name: 'a url without credentials', url: TEST_URL },
            { name: 'a url with credentials', url: CREDENTIALS_URL },
        ])('reports the sanitized url when reading the body fails for $name', async ({ url }) => {
            const body = new Readable({
                read(): void {
                    this.push(FILTER_CONTENT);
                    this.destroy(new Error('terminated'));
                },
            });

            nock(TEST_HOST)
                .get(TEST_PATH)
                .reply(200, body, { 'Content-Type': 'text/plain' });

            const error = await getExternalFile(url).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toBe(`Failed to request url '${TEST_URL}'`);
            expect((error as Error).cause).toBeInstanceOf(Error);
            expect(((error as Error).cause as Error).message).toBe('terminated');
        });
    });

    describe('getLocalFile', () => {
        it('returns content from a file: URL', async () => {
            await withTempDirectory(async (directory) => {
                const filePath = nodePath.join(directory, 'filter.txt');
                await fs.writeFile(filePath, FILTER_CONTENT);

                const result = await getLocalFile(pathToFileURL(filePath).href);

                expect(result).toEqual({
                    content: FILTER_CONTENT,
                    headers: undefined,
                });
            });
        });

        it.each([
            {
                name: 'a non-local host',
                url: 'file://example.org/filter.txt',
            },
            {
                name: 'an encoded separator',
                url: 'file:///tmp/filter%2Flist.txt',
            },
            {
                name: 'a malformed escape',
                url: 'file:///tmp/filter%GGlist.txt',
            },
        ])('reports the source URL when a file: URL cannot be converted: $name', async ({ url }) => {
            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toContain(url);
        });

        it('does not leak credentials when a file: URL cannot be converted', async () => {
            const url = 'file://user:secret@example.org/filter.txt';
            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('secret');
            expect((error as Error).message).toContain('file://example.org/filter.txt');
        });

        it.skipIf(process.platform === 'win32')(
            'does not leak credentials from a file: URL error',
            async () => {
                await withTempDirectory(async (directory) => {
                    const filePath = nodePath.join(directory, 'user:secret@example.org', 'missing.txt');

                    const error = await getLocalFile(pathToFileURL(filePath).href)
                        .catch((e: unknown) => e);

                    expect(error).toBeInstanceOf(Error);
                    expect(getErrorChainText(error)).not.toContain('secret');
                    expect((error as Error & { path?: string }).path)
                        .toBe(nodePath.join(directory, 'example.org', 'missing.txt'));
                });
            },
        );

        it.skipIf(process.platform === 'win32')(
            'does not leak percent-encoded credentials from a file: URL error',
            async () => {
                await withTempDirectory(async (directory) => {
                    const filePath = nodePath.join(directory, 'user:secret@example.org', 'missing.txt');
                    const encodedUrl = pathToFileURL(filePath).href
                        .replace('user:secret@example.org', 'user%3Asecret%40example.org');

                    const error = await getLocalFile(encodedUrl).catch((e: unknown) => e);

                    expect(error).toBeInstanceOf(Error);
                    expect(getErrorChainText(error)).not.toContain('secret');
                    expect(getErrorChainText(error)).not.toContain('user%3Asecret%40example.org');
                    expect((error as Error & { path?: string }).path)
                        .toBe(nodePath.join(directory, 'example.org', 'missing.txt'));
                });
            },
        );

        it.each([
            {
                name: 'one slash after the scheme',
                url: 'https:/user:secret@example.org/filter.txt',
                leaked: 'secret',
            },
            {
                name: 'no slashes after the scheme',
                url: 'https:user:secret@example.org/filter.txt',
                leaked: 'secret',
            },
            {
                name: 'backslashes after the scheme',
                url: 'https:\\user:secret@example.org\\filter.txt',
                leaked: 'secret',
            },
            {
                name: 'a question mark in the password',
                url: 'https:/user:pa?ss@example.org/filter.txt',
                leaked: 'pa?ss',
            },
            {
                name: 'a hash in the password',
                url: 'https:/user:pa#ss@example.org/filter.txt',
                leaked: 'pa#ss',
            },
            {
                name: 'a space in the password',
                url: 'https:/user:pa ss@example.org/filter.txt',
                leaked: 'pa ss',
            },
            {
                name: 'a normalized double slash',
                url: "https:/user:pa'ss-secret@example.org//list.txt",
                leaked: "pa'ss-secret",
            },
            {
                name: 'a single-label host with a hash at the start of the password',
                url: 'https:/admin:#Secret1@localhost/filter.txt',
                leaked: '#Secret1',
            },
            {
                name: 'a single-label host with a question mark at the start of the password',
                url: 'https:/admin:?Secret1@localhost/filter.txt',
                leaked: '?Secret1',
            },
            ...MALFORMED_PASSWORD_CASES.map(({ name, password, leaked }) => ({
                name,
                url: `https:/user:${password}@example.org/filter.txt`,
                leaked,
            })),
            ...MALFORMED_PASSWORD_CASES.map(({ name, password, leaked }) => ({
                name: `a directory prefix and ${name}`,
                url: `/filters/https:/user:${password}@example.org/filter.txt`,
                leaked,
            })),
        ])('does not leak credentials from a local path error with $name', async ({ url, leaked }) => {
            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain(leaked);
            expect((error as Error & { path?: string }).path).not.toContain(leaked);
        });

        it.each([
            'https:/admin:2024#Secret1@example.org/filter.txt',
            'https:/admin:2024?Secret1@example.org/filter.txt',
        ])('does not leak a digit-first password from a local path error: %s', async (url) => {
            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('Secret1');
            expect((error as Error & { path?: string }).path).not.toContain('Secret1');
        });

        it.each([
            {
                name: 'a scheme-less userinfo',
                url: 'adg-user:pass@example.org/list.txt',
                leaked: 'adg-user:pass',
            },
            {
                name: 'a scheme-less userinfo whose password starts with a space',
                url: 'adg-user: pa ss@example.org/list.txt',
                leaked: 'adg-user: pa ss',
            },
            {
                name: 'a relative path with a userinfo',
                url: 'filters/adg-user:pass@example.org/list.txt',
                leaked: 'adg-user:pass',
            },
            {
                name: 'a digit-first password with a slash',
                url: 'admin:2024#Se/cret@example.org/list.txt',
                leaked: '2024#Se/cret',
            },
        ])('does not leak credentials from a scheme-less path with $name', async ({ url, leaked }) => {
            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain(leaked);
            expect((error as Error & { path?: string }).path).not.toContain(leaked);
        });
    });

    describe('getExternalFileHeaders', () => {
        it('returns Last-Modified from a HEAD request', async () => {
            nock(TEST_HOST)
                .head(TEST_PATH)
                .reply(200, undefined, { 'Last-Modified': LAST_MODIFIED });

            const headers = await getExternalFileHeaders(TEST_URL);

            expect(headers).toEqual({ lastModified: LAST_MODIFIED });
        });

        it('sends the credentials from the URL in the Authorization header', async () => {
            const scope = nock(TEST_HOST)
                .head(TEST_PATH)
                .matchHeader('Authorization', basicAuth('user:password'))
                .reply(200, undefined, { 'Last-Modified': LAST_MODIFIED });

            const headers = await getExternalFileHeaders(CREDENTIALS_URL);

            expect(headers).toEqual({ lastModified: LAST_MODIFIED });
            expect(scope.isDone()).toBe(true);
        });

        it('returns undefined on a non-200 status', async () => {
            nock(TEST_HOST)
                .head(TEST_PATH)
                .reply(404, undefined, { 'Last-Modified': LAST_MODIFIED });

            const headers = await getExternalFileHeaders(TEST_URL);

            expect(headers).toBeUndefined();
        });

        it('returns undefined when the request fails', async () => {
            nock(TEST_HOST)
                .head(TEST_PATH)
                .replyWithError('connection refused');

            const headers = await getExternalFileHeaders(TEST_URL);

            expect(headers).toBeUndefined();
        });
    });
});
