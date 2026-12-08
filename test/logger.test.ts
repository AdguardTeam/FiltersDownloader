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

import { FiltersDownloader } from '../src';

const HOST = 'http://localhost:3000';
const FILTER_PATH = '/fixtures/patch-unchanged/filter.txt';

const RAW_FILTER = [
    '! Diff-Path: patches/v1.0.1-s-1702460925-5.patch',
    '||example.org^',
    '!#include included.txt',
].join('\n');

/**
 * Prepares a patch request that leaves the filter content unchanged.
 *
 * @param filterPath Path of the filter file.
 *
 * @returns Nock scope for the patch request.
 */
const mockUnchangedPatch = (filterPath: string): nock.Scope => {
    const patchPath = new URL('patches/v1.0.1-s-1702460925-5.patch', `${HOST}${filterPath}`).pathname;

    return nock(HOST).get(patchPath).reply(204);
};

/**
 * Prepares an included file request.
 *
 * @returns Nock scope for the included file request.
 */
const mockIncludedFile = (): nock.Scope => nock(HOST)
    .get('/fixtures/patch-unchanged/included.txt')
    .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

describe('logger option', () => {
    beforeAll(() => {
        nock.disableNetConnect();
    });

    afterAll(() => {
        nock.enableNetConnect();
    });

    afterEach(() => {
        nock.cleanAll();
        vi.restoreAllMocks();
    });

    it('writes nothing to the console when no logger is passed', async () => {
        const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => undefined);
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const consoleDebug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
        const consoleTrace = vi.spyOn(console, 'trace').mockImplementation(() => undefined);
        mockUnchangedPatch(FILTER_PATH);
        mockIncludedFile();

        const result = await FiltersDownloader.downloadWithRaw(`${HOST}${FILTER_PATH}`, {
            rawFilter: RAW_FILTER,
        });

        expect(result.rawFilter).toBe(RAW_FILTER);
        expect(consoleLog).not.toHaveBeenCalled();
        expect(consoleInfo).not.toHaveBeenCalled();
        expect(consoleWarn).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        expect(consoleDebug).not.toHaveBeenCalled();
        expect(consoleTrace).not.toHaveBeenCalled();
    });

    it('writes nothing to the console when verbose is true', async () => {
        const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => undefined);
        const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const consoleDebug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
        const consoleTrace = vi.spyOn(console, 'trace').mockImplementation(() => undefined);
        mockUnchangedPatch(FILTER_PATH);
        mockIncludedFile();

        const result = await FiltersDownloader.downloadWithRaw(`${HOST}${FILTER_PATH}`, {
            rawFilter: RAW_FILTER,
            verbose: true,
        });

        expect(result.rawFilter).toBe(RAW_FILTER);
        expect(consoleLog).not.toHaveBeenCalled();
        expect(consoleInfo).not.toHaveBeenCalled();
        expect(consoleWarn).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        expect(consoleDebug).not.toHaveBeenCalled();
        expect(consoleTrace).not.toHaveBeenCalled();
    });

    it('passes the unchanged update message to logger.debug', async () => {
        const debug = vi.fn();
        mockUnchangedPatch(FILTER_PATH);
        mockIncludedFile();

        await FiltersDownloader.downloadWithRaw(`${HOST}${FILTER_PATH}`, {
            rawFilter: RAW_FILTER,
            logger: { debug },
        });

        expect(debug).toHaveBeenCalledWith(
            `Update is not available for '${HOST}${FILTER_PATH}'`,
        );
    });

    it('passes the patch failure message to logger.debug', async () => {
        const debug = vi.fn();
        const filterUrl = `${HOST}${FILTER_PATH}`;
        nock(HOST)
            .get('/fixtures/patch-unchanged/patches/v1.0.1-s-1702460925-5.patch')
            .reply(500);

        const result = await FiltersDownloader.downloadWithRaw(filterUrl, {
            rawFilter: [
                '! Diff-Path: patches/v1.0.1-s-1702460925-5.patch',
                '||example.org^',
            ].join('\n'),
            logger: { debug },
        });

        expect(result.isPatchUpdateFailed).toBe(true);
        expect(debug).toHaveBeenCalledWith(
            `Patch update failed for '${filterUrl}', downloading the full filter`,
        );
    });

    it('passes the missing Diff-Path message to logger.debug', async () => {
        const debug = vi.fn();
        const filterUrl = `${HOST}${FILTER_PATH}`;
        nock(HOST)
            .get(FILTER_PATH)
            .reply(200, '||example.org^', { 'Content-Type': 'text/plain' });

        await FiltersDownloader.downloadWithRaw(filterUrl, {
            rawFilter: '||example.org^',
            logger: { debug },
        });

        expect(debug).toHaveBeenCalledWith(
            `The filter has no '! Diff-Path:' directive, downloading the full filter for '${filterUrl}'`,
        );
    });

    it('passes the empty response error to logger.error from download()', async () => {
        const error = vi.fn();
        const filterUrl = `${HOST}${FILTER_PATH}`;
        nock(HOST)
            .get(FILTER_PATH)
            .reply(200, '', { 'Content-Type': 'text/plain' });

        await expect(FiltersDownloader.download(filterUrl, undefined, {
            logger: { error },
        })).rejects.toThrow('Response is empty');

        expect(error).toHaveBeenCalledWith(`Response is empty for '${filterUrl}'`);
    });

    it('ignores an exception from a consumer logger method', async () => {
        const debug = vi.fn((): void => {
            throw new Error('sink is down');
        });
        mockUnchangedPatch(FILTER_PATH);
        mockIncludedFile();

        await expect(FiltersDownloader.downloadWithRaw(`${HOST}${FILTER_PATH}`, {
            rawFilter: RAW_FILTER,
            logger: { debug },
        })).resolves.toBeDefined();

        expect(debug).toHaveBeenCalled();
    });

    it('accepts a partial logger without throwing', async () => {
        const error = vi.fn();
        mockUnchangedPatch(FILTER_PATH);
        mockIncludedFile();

        await expect(FiltersDownloader.downloadWithRaw(`${HOST}${FILTER_PATH}`, {
            rawFilter: RAW_FILTER,
            logger: { error },
        })).resolves.toBeDefined();

        expect(error).not.toHaveBeenCalled();
    });

    it('redacts credentials from a URL in a log message', async () => {
        const debug = vi.fn();
        const filterPath = '/fixtures/patch-unchanged/user:pass@example.org/filter.txt';
        const filterUrl = `${HOST}${filterPath}`;
        mockUnchangedPatch(filterPath);
        mockIncludedFile();

        await FiltersDownloader.downloadWithRaw(filterUrl, {
            rawFilter: [
                '! Diff-Path: patches/v1.0.1-s-1702460925-5.patch',
                '||example.org^',
            ].join('\n'),
            logger: { debug },
        });

        expect(debug).toHaveBeenCalledWith(
            `Update is not available for '${HOST}/fixtures/patch-unchanged/example.org/filter.txt'`,
        );
        expect(debug.mock.calls[0][0]).not.toContain('user:pass');
    });
});
