import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import {
    EXTERNAL_FILE_RETRY_DELAY_MS,
    getExternalFile,
    getExternalFileHeaders,
    getLocalFile,
} from '../../src/browser/file-download-wrapper';
import { PREFERRED_CONTENT_TYPE } from '../../src/common/content-type';
import { type FileDownloadHeaders } from '../../src/common/types';
import { FiltersDownloader } from '../../src/index.browser';
import { getErrorChainText } from '../helpers/get-error-chain-text';
import { MALFORMED_PASSWORD_CASES } from '../helpers/malformed-password-cases';

const NETWORK_URL = 'https://example.org/filter.txt';
const LOCAL_URL = 'file:///filters/filter.txt';
const EMPTY_LOCAL_URL = 'file:///filters/empty.txt';
const EMPTY_URL = '';
const INVALID_URL = 'not a valid url';
const FILTER_CONTENT = '||example.com^';
const SUPPORTED_CONTENT_TYPE = 'text/plain';
const UNSUPPORTED_CONTENT_TYPE = 'application/json';
const LAST_MODIFIED = 'Wed, 2 Jan 2026 07:28:00 GMT';

interface StubHeaders {
    /**
     * Value of the Content-Type header.
     */
    contentType: string | null;
    /**
     * Value of the Last-Modified header.
     */
    lastModified: string | null;
}

interface FetchResponseStub {
    status: number;
    url: string;
    headers: {
        get: (header: string) => string | null;
    };
    text: () => Promise<string>;
}

interface XhrStub extends Partial<XMLHttpRequest> {
    onload: (() => void) | null;
    onerror: (() => void) | null;
    onabort: (() => void) | null;
    ontimeout: (() => void) | null;
}

interface ResolveCase {
    name: string;
    responseUrl: string;
    contentType: string | null;
    lastModified: string | null;
    expectedHeaders: FileDownloadHeaders | undefined;
}

interface RejectCase {
    name: string;
    responseUrl: string;
    contentType: string;
}

interface XhrStubOptions {
    responseUrl: string;
    contentType?: string | null;
    lastModified?: string | null;
    responseText?: string;
    status?: number;
    statusText?: string;
    openError?: Error;
    emitError?: boolean;
    contentByUrl?: Record<string, string>;
    requestedUrls?: string[];
}

/**
 * Returns a response header value from the stub header values.
 *
 * @param header Header name.
 * @param headers Header values.
 *
 * @returns Header value or null.
 */
const getStubHeader = (
    header: string,
    headers: StubHeaders,
): string | null => {
    switch (header.toLowerCase()) {
        case 'content-type':
            return headers.contentType;
        case 'last-modified':
            return headers.lastModified;
        default:
            return null;
    }
};

/**
 * Creates a successful fetch response stub.
 *
 * @param responseUrl Value of the response URL.
 * @param contentType Value of the Content-Type header.
 * @param lastModified Value of the Last-Modified header.
 *
 * @returns Fetch response stub.
 */
const createFetchResponse = (
    responseUrl: string,
    contentType: string | null = SUPPORTED_CONTENT_TYPE,
    lastModified: string | null = null,
): FetchResponseStub => ({
    status: 200,
    url: responseUrl,
    headers: {
        get: vi.fn((header: string): string | null => getStubHeader(header, { contentType, lastModified })),
    },
    text: async (): Promise<string> => FILTER_CONTENT,
});

/**
 * Creates a mock XMLHttpRequest constructor.
 *
 * @param options Response values for the stub.
 * @param options.responseUrl Value of the response URL.
 * @param options.contentType Value of the Content-Type header.
 * @param options.lastModified Value of the Last-Modified header.
 * @param options.responseText Value of the response text.
 * @param options.status Value of the response status.
 * @param options.statusText Value of the response status text.
 * @param options.openError Error that the `open` method throws.
 * @param options.emitError Whether `send` emits an error instead of a load.
 * @param options.contentByUrl Response text by request URL.
 * @param options.requestedUrls Array that receives the request URLs.
 *
 * @returns Mock XMLHttpRequest constructor.
 */
const createXhrConstructor = ({
    responseUrl,
    contentType = SUPPORTED_CONTENT_TYPE,
    lastModified = null,
    responseText = FILTER_CONTENT,
    status = 200,
    statusText = '',
    openError,
    emitError = false,
    contentByUrl,
    requestedUrls,
}: XhrStubOptions): ReturnType<typeof vi.fn> => {
    /**
     * Creates a stub XMLHttpRequest instance.
     *
     * @returns XMLHttpRequest stub.
     */
    function MockXMLHttpRequest(): XhrStub {
        let currentResponseText = contentByUrl ? '' : responseText;

        const xhr: XhrStub = {
            status,
            statusText,
            responseURL: responseUrl,
            get responseText(): string {
                return currentResponseText;
            },
            onload: null,
            onerror: null,
            onabort: null,
            ontimeout: null,
            open: (_method: string, url: string | URL): void => {
                const requestUrl = String(url);
                requestedUrls?.push(requestUrl);
                if (openError) {
                    throw openError;
                }
                if (contentByUrl) {
                    currentResponseText = contentByUrl[requestUrl] ?? '';
                }
            },
            setRequestHeader: vi.fn(),
            overrideMimeType: vi.fn(),
            getResponseHeader: vi.fn((header: string): string | null => getStubHeader(header, {
                contentType,
                lastModified,
            })),
            send: (): void => {
                queueMicrotask(() => {
                    if (emitError) {
                        xhr.onerror?.();
                        return;
                    }
                    xhr.onload?.();
                });
            },
        };

        return xhr;
    }

    return vi.fn(MockXMLHttpRequest);
};

const FETCH_RESOLVE_CASES: ResolveCase[] = [
    {
        name: 'the response URL is empty',
        responseUrl: EMPTY_URL,
        contentType: SUPPORTED_CONTENT_TYPE,
        lastModified: null,
        expectedHeaders: undefined,
    },
    {
        name: 'the response URL cannot be parsed',
        responseUrl: INVALID_URL,
        contentType: SUPPORTED_CONTENT_TYPE,
        lastModified: null,
        expectedHeaders: undefined,
    },
    {
        name: 'the response URL is empty and Content-Type is missing',
        responseUrl: EMPTY_URL,
        contentType: null,
        lastModified: null,
        expectedHeaders: undefined,
    },
    {
        name: 'the response URL cannot be parsed and Content-Type is missing',
        responseUrl: INVALID_URL,
        contentType: null,
        lastModified: null,
        expectedHeaders: undefined,
    },
    {
        name: 'the response URL is a network URL and Last-Modified is present',
        responseUrl: NETWORK_URL,
        contentType: SUPPORTED_CONTENT_TYPE,
        lastModified: LAST_MODIFIED,
        expectedHeaders: { lastModified: LAST_MODIFIED },
    },
    {
        name: 'the response URL is a network URL and Last-Modified is absent',
        responseUrl: NETWORK_URL,
        contentType: SUPPORTED_CONTENT_TYPE,
        lastModified: null,
        expectedHeaders: undefined,
    },
    {
        name: 'the response URL is unknown and Last-Modified is present',
        responseUrl: EMPTY_URL,
        contentType: SUPPORTED_CONTENT_TYPE,
        lastModified: LAST_MODIFIED,
        expectedHeaders: { lastModified: LAST_MODIFIED },
    },
];

const FETCH_REJECT_CASES: RejectCase[] = [
    {
        name: 'the response URL is a network URL and Content-Type is unsupported',
        responseUrl: NETWORK_URL,
        contentType: UNSUPPORTED_CONTENT_TYPE,
    },
    {
        name: 'the response URL is unknown and Content-Type is unsupported',
        responseUrl: EMPTY_URL,
        contentType: UNSUPPORTED_CONTENT_TYPE,
    },
];

const XHR_RESOLVE_CASES: ResolveCase[] = [
    ...FETCH_RESOLVE_CASES,
    {
        name: 'the response URL is a local file URL',
        responseUrl: LOCAL_URL,
        contentType: null,
        lastModified: LAST_MODIFIED,
        expectedHeaders: undefined,
    },
    {
        name: 'the response URL is a local file URL and Content-Type is unsupported',
        responseUrl: LOCAL_URL,
        contentType: UNSUPPORTED_CONTENT_TYPE,
        lastModified: null,
        expectedHeaders: undefined,
    },
];

const XHR_REJECT_CASES: RejectCase[] = [
    {
        name: 'the response URL is a network URL and Content-Type is unsupported',
        responseUrl: NETWORK_URL,
        contentType: UNSUPPORTED_CONTENT_TYPE,
    },
    {
        name: 'the response URL is unknown and Content-Type is unsupported',
        responseUrl: EMPTY_URL,
        contentType: UNSUPPORTED_CONTENT_TYPE,
    },
];

describe('browser file download wrapper', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    describe('fetch path', () => {
        it.each(FETCH_RESOLVE_CASES)('should resolve when $name', async ({
            responseUrl,
            contentType,
            lastModified,
            expectedHeaders,
        }) => {
            const fetchMock = vi.fn().mockResolvedValue(
                createFetchResponse(responseUrl, contentType, lastModified),
            );
            vi.stubGlobal('fetch', fetchMock);

            await expect(getExternalFile(NETWORK_URL)).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: expectedHeaders,
            });
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it('should not send request headers in the GET request', async () => {
            const fetchMock = vi.fn().mockResolvedValue(createFetchResponse(NETWORK_URL));
            vi.stubGlobal('fetch', fetchMock);

            await expect(getExternalFile(NETWORK_URL)).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: undefined,
            });
            expect(fetchMock).toHaveBeenCalledTimes(1);

            const [url, options] = fetchMock.mock.calls[0];
            expect(url).toBe(NETWORK_URL);
            expect(options).toStrictEqual({ cache: 'no-cache' });
        });

        it('should skip header checks for a local file URL', async () => {
            const response = createFetchResponse(LOCAL_URL, UNSUPPORTED_CONTENT_TYPE, LAST_MODIFIED);
            const fetchMock = vi.fn().mockResolvedValue(response);
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            await expect(getLocalFile(LOCAL_URL)).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: undefined,
            });
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(response.headers.get).not.toHaveBeenCalled();
        });

        it.each(FETCH_REJECT_CASES)('should reject when $name', async ({
            responseUrl,
            contentType,
        }) => {
            const fetchMock = vi.fn().mockResolvedValue(
                createFetchResponse(responseUrl, contentType),
            );
            vi.stubGlobal('fetch', fetchMock);

            await expect(getExternalFile(NETWORK_URL)).rejects.toThrow(
                'Response content type should be one of',
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it('should not include credentials in the status error', async () => {
            const response = createFetchResponse(NETWORK_URL);
            response.status = 500;
            const fetchMock = vi.fn().mockResolvedValue(response);
            vi.stubGlobal('fetch', fetchMock);

            const error = await getExternalFile('https://user:secret@example.org/filter.txt')
                .catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('secret');
        });

        it('should keep a DOMException error and redact its message', async () => {
            const url = 'https://user:secret@example.org/filter.txt';
            const fetchMock = vi.fn().mockRejectedValue(
                new DOMException(
                    `Request cannot be constructed from a URL that includes credentials: ${url}`,
                    'SecurityError',
                ),
            );
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).name).toBe('NetworkError');
            expect((error as Error).cause).toBeInstanceOf(DOMException);
            expect(getErrorChainText(error)).not.toContain('secret');
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it.each(MALFORMED_PASSWORD_CASES)('should not leak $name in a fetch error', async ({
            password,
            leaked,
        }) => {
            const url = `https://user:${password}@example.org/filter.txt`;
            const fetchMock = vi.fn().mockRejectedValue(
                new DOMException(
                    `Request cannot be constructed from a URL that includes credentials: ${url}`,
                    'SecurityError',
                ),
            );
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain(leaked);
        });

        it('should not leak credentials when the username contains a space', async () => {
            const url = 'https://user name:secret@example.org/filter.txt';
            const fetchMock = vi.fn().mockRejectedValue(
                new DOMException(`Cannot fetch ${url}`, 'SecurityError'),
            );
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('secret');
        });

        it('should not leak a hash at the start of the password for a single-label host', async () => {
            const url = 'http://user:#pw@fileserver/filter.txt';
            const fetchMock = vi.fn().mockRejectedValue(
                new DOMException(`Cannot fetch ${url}`, 'SecurityError'),
            );
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('#pw');
            expect(getErrorChainText(error)).toContain('http://fileserver/filter.txt');
        });

        it.each([
            'https://admin:2024#Secret1@example.org/filter.txt',
            'https://admin:2024?Secret1@example.org/filter.txt',
        ])('should not leak a password that starts with digits and contains ? or #: %s', async (url) => {
            const fetchMock = vi.fn().mockRejectedValue(
                new DOMException(`Cannot fetch ${url}`, 'SecurityError'),
            );
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('Secret1');
            expect(getErrorChainText(error)).toContain('https://example.org/filter.txt');
        });

        it('should not leak credentials from a scheme-less url', async () => {
            const url = 'adg-user:pass@example.org/filter.txt';
            const fetchMock = vi.fn().mockRejectedValue(
                new DOMException(`Cannot fetch ${url}`, 'SecurityError'),
            );
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('adg-user:pass');
            expect(getErrorChainText(error)).toContain('example.org/filter.txt');
        });

        it('should not leak credentials from a scheme-less url in the fetch status error', async () => {
            const url = 'adg-user:pass@example.org/filter.txt';
            const response = createFetchResponse(url);
            response.status = 500;
            const fetchMock = vi.fn().mockResolvedValue(response);
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('adg-user:pass');
            expect(getErrorChainText(error)).toContain('example.org/filter.txt');
        });

        it('should not leak a scheme-less password that starts with a space', async () => {
            const url = 'adg-user: pa ss@example.org/filter.txt';
            const fetchMock = vi.fn().mockRejectedValue(
                new DOMException(`Cannot fetch ${url}`, 'SecurityError'),
            );
            vi.stubGlobal('fetch', fetchMock);
            vi.stubGlobal('XMLHttpRequest', undefined);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('pa ss');
            expect(getErrorChainText(error)).toContain('example.org/filter.txt');
        });
    });

    describe('HEAD path', () => {
        it('should not send request headers in the HEAD request', async () => {
            const fetchMock = vi.fn().mockResolvedValue(
                createFetchResponse(NETWORK_URL, SUPPORTED_CONTENT_TYPE, LAST_MODIFIED),
            );
            vi.stubGlobal('fetch', fetchMock);

            await expect(getExternalFileHeaders(NETWORK_URL)).resolves.toEqual({
                lastModified: LAST_MODIFIED,
            });
            expect(fetchMock).toHaveBeenCalledTimes(1);

            const [url, options] = fetchMock.mock.calls[0];
            expect(url).toBe(NETWORK_URL);
            expect(options).toStrictEqual({ method: 'HEAD', cache: 'no-cache' });
        });
    });

    describe('retry after a network error', () => {
        beforeEach(() => {
            vi.useFakeTimers();
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('should resolve on the first attempt without scheduling a retry', async () => {
            const fetchMock = vi.fn().mockResolvedValue(createFetchResponse(NETWORK_URL));
            vi.stubGlobal('fetch', fetchMock);

            await expect(getExternalFile(NETWORK_URL)).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: undefined,
            });
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(vi.getTimerCount()).toBe(0);
        });

        it('should retry once and resolve when the first fetch rejects', async () => {
            const fetchMock = vi.fn()
                .mockRejectedValueOnce(new TypeError('Failed to fetch'))
                .mockResolvedValueOnce(createFetchResponse(NETWORK_URL));
            vi.stubGlobal('fetch', fetchMock);

            const promise = getExternalFile(NETWORK_URL);
            await vi.advanceTimersByTimeAsync(EXTERNAL_FILE_RETRY_DELAY_MS);

            await expect(promise).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: undefined,
            });
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('should not start the retry before the delay when the response body fails', async () => {
            const firstResponse = createFetchResponse(NETWORK_URL);
            firstResponse.text = vi.fn().mockRejectedValueOnce(
                new TypeError('Failed to read response body'),
            );
            const fetchMock = vi.fn()
                .mockResolvedValueOnce(firstResponse)
                .mockResolvedValueOnce(createFetchResponse(NETWORK_URL));
            vi.stubGlobal('fetch', fetchMock);

            const promise = getExternalFile(NETWORK_URL);
            await vi.advanceTimersByTimeAsync(EXTERNAL_FILE_RETRY_DELAY_MS - 1);
            expect(fetchMock).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(1);
            await expect(promise).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: undefined,
            });
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('should preserve the Last-Modified header when the retry succeeds', async () => {
            const fetchMock = vi.fn()
                .mockRejectedValueOnce(new TypeError('Failed to fetch'))
                .mockResolvedValueOnce(createFetchResponse(
                    NETWORK_URL,
                    SUPPORTED_CONTENT_TYPE,
                    LAST_MODIFIED,
                ));
            vi.stubGlobal('fetch', fetchMock);

            const promise = getExternalFile(NETWORK_URL);
            await vi.advanceTimersByTimeAsync(EXTERNAL_FILE_RETRY_DELAY_MS);

            await expect(promise).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: { lastModified: LAST_MODIFIED },
            });
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('should report both errors when both attempts fail', async () => {
            const firstError = new TypeError('Failed to fetch');
            const retryError = new TypeError('Failed to fetch again');
            const fetchMock = vi.fn()
                .mockRejectedValueOnce(firstError)
                .mockRejectedValueOnce(retryError);
            vi.stubGlobal('fetch', fetchMock);

            const promise = getExternalFile(NETWORK_URL);
            const assertion = expect(promise).rejects.toThrow(
                `Failed to request url '${NETWORK_URL}' after retry: `
                + 'Failed to fetch. Retry error: Failed to fetch again',
            );
            await vi.advanceTimersByTimeAsync(EXTERNAL_FILE_RETRY_DELAY_MS);
            await assertion;

            await expect(promise).rejects.toMatchObject({ cause: firstError });
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('should not leak credentials when both attempts fail', async () => {
            const url = 'https://user:secret@example.org/filter.txt';
            const fetchMock = vi.fn()
                .mockRejectedValueOnce(new TypeError(`Failed to fetch ${url}`))
                .mockRejectedValueOnce(new TypeError(`Failed to fetch again ${url}`));
            vi.stubGlobal('fetch', fetchMock);

            const promise = getExternalFile(url).catch((e: unknown) => e);
            await vi.advanceTimersByTimeAsync(EXTERNAL_FILE_RETRY_DELAY_MS);

            const error = await promise;

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('secret');
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('should not leak a malformed password of a single-label host with a query', async () => {
            const url = 'http://user:#Secret1@fileserver?format=adblock';
            const fetchMock = vi.fn()
                .mockRejectedValueOnce(new TypeError('Failed to fetch'))
                .mockRejectedValueOnce(new TypeError('Failed to fetch again'));
            vi.stubGlobal('fetch', fetchMock);

            const promise = getExternalFile(url).catch((e: unknown) => e);
            await vi.advanceTimersByTimeAsync(EXTERNAL_FILE_RETRY_DELAY_MS);

            const error = await promise;

            expect(error).toBeInstanceOf(Error);
            // The retry message uses only `stripUrlCredentials()`, so this
            // pins the single-label query rule without the generic error
            // redaction that `getLocalFile()` also applies.
            expect((error as Error).message)
                .toContain("'http://fileserver?format=adblock'");
            expect(getErrorChainText(error)).not.toContain('#Secret1');
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('should include a non-network retry error in the failure message', async () => {
            const firstError = new TypeError('Failed to fetch');
            const retryResponse = createFetchResponse(NETWORK_URL);
            retryResponse.status = 500;
            const fetchMock = vi.fn()
                .mockRejectedValueOnce(firstError)
                .mockResolvedValueOnce(retryResponse);
            vi.stubGlobal('fetch', fetchMock);

            const promise = getExternalFile(NETWORK_URL);
            const assertion = expect(promise).rejects.toThrow(
                `Failed to request url '${NETWORK_URL}' after retry: `
                + `Failed to fetch. Retry error: Response status for url ${NETWORK_URL} is invalid: 500`,
            );
            await vi.advanceTimersByTimeAsync(EXTERNAL_FILE_RETRY_DELAY_MS);
            await assertion;

            await expect(promise).rejects.toMatchObject({ cause: firstError });
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });

        it('should not retry a non-network error', async () => {
            const response = createFetchResponse(NETWORK_URL);
            response.headers.get = (): string | null => {
                throw new Error('Response headers are not available');
            };
            const fetchMock = vi.fn().mockResolvedValue(response);
            vi.stubGlobal('fetch', fetchMock);

            await expect(getExternalFile(NETWORK_URL)).rejects.toThrow(
                'Response headers are not available',
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it('should not retry an invalid HTTP status', async () => {
            const response = createFetchResponse(NETWORK_URL);
            response.status = 500;
            const fetchMock = vi.fn().mockResolvedValue(response);
            vi.stubGlobal('fetch', fetchMock);

            await expect(getExternalFile(NETWORK_URL)).rejects.toThrow(
                'Response status for url',
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });

        it('should not retry an unsupported content type', async () => {
            const fetchMock = vi.fn().mockResolvedValue(
                createFetchResponse(NETWORK_URL, UNSUPPORTED_CONTENT_TYPE),
            );
            vi.stubGlobal('fetch', fetchMock);

            await expect(getExternalFile(NETWORK_URL)).rejects.toThrow(
                'Response content type should be one of',
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });
    });

    describe('XHR path', () => {
        beforeEach(() => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected fetch call')));
        });

        it.each(XHR_RESOLVE_CASES)('should resolve when $name', async ({
            responseUrl,
            contentType,
            lastModified,
            expectedHeaders,
        }) => {
            const xhrConstructor = createXhrConstructor({ responseUrl, contentType, lastModified });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            await expect(getLocalFile(LOCAL_URL)).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: expectedHeaders,
            });
            expect(xhrConstructor).toHaveBeenCalledTimes(1);
        });

        it.each(XHR_REJECT_CASES)('should reject when $name', async ({
            responseUrl,
            contentType,
        }) => {
            const xhrConstructor = createXhrConstructor({ responseUrl, contentType });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            await expect(getLocalFile(LOCAL_URL)).rejects.toThrow(
                'Response content type should be one of',
            );
            expect(xhrConstructor).toHaveBeenCalledTimes(1);
        });

        it('should not set request headers and should override the MIME type', async () => {
            const xhrConstructor = createXhrConstructor({ responseUrl: LOCAL_URL });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            await expect(getLocalFile(LOCAL_URL)).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: undefined,
            });

            const xhr = xhrConstructor.mock.results[0].value as XhrStub;
            expect(xhr.setRequestHeader).not.toHaveBeenCalled();
            expect(xhr.overrideMimeType).toHaveBeenCalledWith(PREFERRED_CONTENT_TYPE);
        });

        it('should resolve with empty content when the response text is empty', async () => {
            const xhrConstructor = createXhrConstructor({
                responseUrl: LOCAL_URL,
                responseText: '',
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            await expect(getLocalFile(LOCAL_URL)).resolves.toEqual({
                content: '',
                headers: undefined,
            });
            expect(xhrConstructor).toHaveBeenCalledTimes(1);
        });

        it('should reject when the status is not 200', async () => {
            const xhrConstructor = createXhrConstructor({
                responseUrl: LOCAL_URL,
                status: 500,
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            await expect(getLocalFile(LOCAL_URL)).rejects.toThrow(
                `Response status for url ${LOCAL_URL} is invalid: 500`,
            );
            expect(xhrConstructor).toHaveBeenCalledTimes(1);
        });

        it('should reject an empty local file by default', async () => {
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: EMPTY_LOCAL_URL,
                responseText: '',
            }));

            await expect(FiltersDownloader.download(EMPTY_LOCAL_URL, {}))
                .rejects.toThrow('Response is empty');
        });

        it('should return an empty filter when allowEmptyResponse is set', async () => {
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: EMPTY_LOCAL_URL,
                responseText: '',
            }));

            await expect(FiltersDownloader.download(
                EMPTY_LOCAL_URL,
                {},
                { allowEmptyResponse: true },
            )).resolves.toEqual(['']);
        });

        it('should resolve a relative include in a file URL filter', async () => {
            const includedUrl = 'file:///filters/included.txt';
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: LOCAL_URL,
                contentByUrl: {
                    [LOCAL_URL]: '||example.com^\n!#include included.txt',
                    [includedUrl]: '||included.com^',
                },
                requestedUrls,
            }));

            await expect(FiltersDownloader.download(LOCAL_URL, {}))
                .resolves.toEqual(['||example.com^', '||included.com^']);
            expect(requestedUrls).toEqual([LOCAL_URL, includedUrl]);
        });

        it.each([
            { name: 'an absolute file URL include', fileName: 'included.txt' },
            { name: 'an encoded absolute file URL include', fileName: 'a%23b.txt' },
        ])('should resolve $name inside the filter directory', async ({ fileName }) => {
            const includedUrl = `file:///filters/${fileName}`;
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: LOCAL_URL,
                contentByUrl: {
                    [LOCAL_URL]: `||example.com^\n!#include ${includedUrl}`,
                    [includedUrl]: '||included.com^',
                },
                requestedUrls,
            }));

            await expect(FiltersDownloader.download(LOCAL_URL, {}))
                .resolves.toEqual(['||example.com^', '||included.com^']);
            expect(requestedUrls).toEqual([LOCAL_URL, includedUrl]);
        });

        it('should resolve a file:-prefixed name as a relative include', async () => {
            const includedUrl = 'file:///filters/file:notes.txt';
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: LOCAL_URL,
                contentByUrl: {
                    [LOCAL_URL]: '||example.com^\n!#include file:notes.txt',
                    [includedUrl]: '||included.com^',
                },
                requestedUrls,
            }));

            await expect(FiltersDownloader.download(LOCAL_URL, {}))
                .resolves.toEqual(['||example.com^', '||included.com^']);
            expect(requestedUrls).toEqual([LOCAL_URL, includedUrl]);
        });

        it('should ignore an absolute file URL include outside the filter directory', async () => {
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: LOCAL_URL,
                contentByUrl: {
                    [LOCAL_URL]: '||example.com^\n!#include file:///other/included.txt\n||after.com^',
                },
                requestedUrls,
            }));

            await expect(FiltersDownloader.download(LOCAL_URL, {}))
                .resolves.toEqual(['||example.com^', '||after.com^']);
            expect(requestedUrls).toEqual([LOCAL_URL]);
        });

        it('should resolve an absolute file URL include in downloadWithRaw', async () => {
            const includedUrl = 'file:///filters/included.txt';
            const rawFilter = '||example.com^\n!#include file:///filters/included.txt\n||after.com^';
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: LOCAL_URL,
                contentByUrl: {
                    [LOCAL_URL]: rawFilter,
                    [includedUrl]: '||included.com^',
                },
                requestedUrls,
            }));

            await expect(FiltersDownloader.downloadWithRaw(LOCAL_URL, {}))
                .resolves.toEqual({
                    filter: ['||example.com^', '||included.com^', '||after.com^'],
                    rawFilter,
                    headers: undefined,
                });
            expect(requestedUrls).toEqual([LOCAL_URL, includedUrl]);
        });

        it('should ignore an absolute file URL include outside the filter directory in downloadWithRaw', async () => {
            const rawFilter = '||example.com^\n!#include file:///other/included.txt\n||after.com^';
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: LOCAL_URL,
                contentByUrl: { [LOCAL_URL]: rawFilter },
                requestedUrls,
            }));

            await expect(FiltersDownloader.downloadWithRaw(LOCAL_URL, {}))
                .resolves.toEqual({
                    filter: ['||example.com^', '||after.com^'],
                    rawFilter,
                    headers: undefined,
                });
            expect(requestedUrls).toEqual([LOCAL_URL]);
        });

        it('should resolve a relative include in a relative path filter in downloadWithRaw', async () => {
            const sourceUrl = 'filters/filter.txt';
            const includedUrl = 'filters/included.txt';
            const rawFilter = '||example.com^\n!#include included.txt\n||after.com^';
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: sourceUrl,
                contentByUrl: {
                    [sourceUrl]: rawFilter,
                    [includedUrl]: '||included.com^',
                },
                requestedUrls,
            }));

            await expect(FiltersDownloader.downloadWithRaw(sourceUrl, {}))
                .resolves.toEqual({
                    filter: ['||example.com^', '||included.com^', '||after.com^'],
                    rawFilter,
                    headers: undefined,
                });
            expect(requestedUrls).toEqual([sourceUrl, includedUrl]);
        });

        it('should ignore an absolute file URL include in a relative path filter in downloadWithRaw', async () => {
            const sourceUrl = 'filters/filter.txt';
            const rawFilter = '||example.com^\n!#include file:///other/included.txt\n||after.com^';
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: sourceUrl,
                contentByUrl: { [sourceUrl]: rawFilter },
                requestedUrls,
            }));

            await expect(FiltersDownloader.downloadWithRaw(sourceUrl, {}))
                .resolves.toEqual({
                    filter: ['||example.com^', '||after.com^'],
                    rawFilter,
                    headers: undefined,
                });
            expect(requestedUrls).toEqual([sourceUrl]);
        });

        it('should ignore an absolute file URL include in an extension URL filter in downloadWithRaw', async () => {
            const sourceUrl = 'chrome-extension://extension-id/filters/filter.txt';
            const rawFilter = '||example.com^\n!#include file:///other/included.txt\n||after.com^';
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: sourceUrl,
                contentByUrl: { [sourceUrl]: rawFilter },
                requestedUrls,
            }));

            await expect(FiltersDownloader.downloadWithRaw(sourceUrl, {}))
                .resolves.toEqual({
                    filter: ['||example.com^', '||after.com^'],
                    rawFilter,
                    headers: undefined,
                });
            expect(requestedUrls).toEqual([sourceUrl]);
        });

        it('should reject an absolute URL include with a different origin in downloadWithRaw', async () => {
            const includedUrl = 'https://example.org/included.txt';
            const rawFilter = `||example.com^\n!#include ${includedUrl}\n||after.com^`;
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: LOCAL_URL,
                contentByUrl: { [LOCAL_URL]: rawFilter },
                requestedUrls,
            }));

            await expect(FiltersDownloader.downloadWithRaw(LOCAL_URL, {}))
                .rejects.toThrow('Include url is rejected with origin: https://example.org');
            expect(requestedUrls).toEqual([LOCAL_URL]);
        });

        it('should reject another origin in a relative path filter in downloadWithRaw', async () => {
            const sourceUrl = 'filters/filter.txt';
            const includedUrl = 'https://example.org/included.txt';
            const rawFilter = `||example.com^\n!#include ${includedUrl}\n||after.com^`;
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: sourceUrl,
                contentByUrl: { [sourceUrl]: rawFilter },
                requestedUrls,
            }));

            await expect(FiltersDownloader.downloadWithRaw(sourceUrl, {}))
                .rejects.toThrow('Include url is rejected with origin: https://example.org');
            expect(requestedUrls).toEqual([sourceUrl]);
        });

        it('should resolve an absolute file URL include with no origin', async () => {
            const includedUrl = 'file:///filters/included.txt';
            const requestedUrls: string[] = [];
            vi.stubGlobal('XMLHttpRequest', createXhrConstructor({
                responseUrl: includedUrl,
                contentByUrl: { [includedUrl]: '||included.com^' },
                requestedUrls,
            }));

            await expect(FiltersDownloader.resolveIncludes(
                ['!#include file:///filters/included.txt'],
                undefined,
            )).resolves.toEqual(['||included.com^']);
            expect(requestedUrls).toEqual([includedUrl]);
        });

        it('should ignore an absolute file URL include with an empty origin', async () => {
            await expect(FiltersDownloader.resolveIncludes(
                ['!#include file:///filters/included.txt'],
                '',
            )).resolves.toEqual([]);
        });

        it('should not read response headers for a local file URL', async () => {
            const xhrConstructor = createXhrConstructor({
                responseUrl: LOCAL_URL,
                contentType: UNSUPPORTED_CONTENT_TYPE,
                lastModified: LAST_MODIFIED,
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            await expect(getLocalFile(LOCAL_URL)).resolves.toEqual({
                content: FILTER_CONTENT,
                headers: undefined,
            });

            const xhr = xhrConstructor.mock.results[0].value as XhrStub;
            expect(xhr.getResponseHeader).not.toHaveBeenCalled();
        });

        it('should reject an invalid status before reading response headers', async () => {
            const xhrConstructor = createXhrConstructor({
                responseUrl: NETWORK_URL,
                contentType: UNSUPPORTED_CONTENT_TYPE,
                status: 500,
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            await expect(getLocalFile(NETWORK_URL)).rejects.toThrow(
                `Response status for url ${NETWORK_URL} is invalid: 500`,
            );

            const xhr = xhrConstructor.mock.results[0].value as XhrStub;
            expect(xhr.getResponseHeader).not.toHaveBeenCalled();
        });

        it('should reject when the load handler throws', async () => {
            // A network URL is used because the wrapper does not read headers
            // for a local URL.
            const xhrConstructor = createXhrConstructor({ responseUrl: NETWORK_URL });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            const promise = getLocalFile(NETWORK_URL);
            const xhr = xhrConstructor.mock.results[0].value as XhrStub;
            xhr.getResponseHeader = (): string | null => {
                throw new Error('Header access failed');
            };

            await expect(promise).rejects.toThrow('Header access failed');
        });

        it('should not include credentials in the status error', async () => {
            const xhrConstructor = createXhrConstructor({
                responseUrl: NETWORK_URL,
                status: 500,
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            const error = await getLocalFile('https://user:secret@example.org/filter.txt')
                .catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('secret');
        });

        it('should not include credentials from a scheme-less url in the status error', async () => {
            const url = 'adg-user:pass@example.org/filter.txt';
            const xhrConstructor = createXhrConstructor({
                responseUrl: url,
                status: 500,
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('adg-user:pass');
            expect(getErrorChainText(error)).toContain('example.org/filter.txt');
        });

        it('should not include credentials in the request error', async () => {
            const xhrConstructor = createXhrConstructor({
                responseUrl: NETWORK_URL,
                statusText: 'https://user:secret@example.org/filter.txt',
                emitError: true,
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            const error = await getLocalFile('https://example.org/filter.txt')
                .catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('secret');
        });

        it('should keep a DOMException error and redact its message', async () => {
            const url = 'https://user:secret@example.org/filter.txt';
            const openError = new DOMException(`Cannot open ${url}`, 'SyntaxError');
            const xhrConstructor = createXhrConstructor({
                responseUrl: LOCAL_URL,
                openError,
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBe(openError);
            expect(getErrorChainText(error)).not.toContain('secret');
        });

        it.each(MALFORMED_PASSWORD_CASES)('should not leak $name in an XHR open error', async ({
            password,
            leaked,
        }) => {
            const url = `https://user:${password}@example.org/filter.txt`;
            const openError = new DOMException(`Cannot open ${url}`, 'SyntaxError');
            const xhrConstructor = createXhrConstructor({
                responseUrl: LOCAL_URL,
                openError,
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBe(openError);
            expect(getErrorChainText(error)).not.toContain(leaked);
        });

        it.each([
            {
                name: 'a password',
                url: '/filters/https:/user:secret@example.org/filter.txt',
                leaked: 'secret',
            },
            ...MALFORMED_PASSWORD_CASES.map(({ name, password, leaked }) => ({
                name,
                url: `/filters/https:/user:${password}@example.org/filter.txt`,
                leaked,
            })),
        ])('should not leak credentials from a local path with $name', async ({ url, leaked }) => {
            const xhrConstructor = createXhrConstructor({
                responseUrl: LOCAL_URL,
                openError: new Error(`Cannot open ${url}`),
            });
            vi.stubGlobal('XMLHttpRequest', xhrConstructor);

            const error = await getLocalFile(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain(leaked);
        });
    });
});
