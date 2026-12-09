import {
    describe,
    it,
    expect,
    beforeAll,
    afterAll,
    afterEach,
} from 'vitest';
import path from 'path';
import { pathToFileURL } from 'node:url';
import fs from 'fs/promises';
import nock from 'nock';
import mockFs from 'mock-fs';

import { FiltersDownloader } from '../src';
import { server } from './server';
import { mergeErrorDetails } from '../src/helpers/logger';
import { getErrorChainText } from './helpers/get-error-chain-text';
import { withTempDirectory } from './helpers/with-temp-directory';

/**
 * A promise together with the function that resolves it.
 */
interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
}

/**
 * Unhandled promise rejections collected while a test runs.
 */
interface UnhandledRejectionTracker {
    rejections: unknown[];
    stop: () => void;
}

/**
 * Creates a promise that the test resolves explicitly.
 *
 * @returns The promise and the function that resolves it.
 */
const createDeferred = <T>(): Deferred<T> => {
    let resolveDeferred: (value: T) => void = () => undefined;
    const promise = new Promise<T>((resolve) => {
        resolveDeferred = resolve;
    });

    return { promise, resolve: resolveDeferred };
};

/**
 * Starts collecting the unhandled promise rejections.
 *
 * @returns The collected rejections and the function that stops the collection.
 */
const trackUnhandledRejections = (): UnhandledRejectionTracker => {
    const rejections: unknown[] = [];
    const listener = (reason: unknown): void => {
        rejections.push(reason);
    };

    process.on('unhandledRejection', listener);

    return {
        rejections,
        stop: (): void => {
            process.off('unhandledRejection', listener);
        },
    };
};

/**
 * Gives the queued promise callbacks and the I/O events a chance to run.
 *
 * @returns A promise that resolves after the queued work runs.
 */
const flushPendingWork = async (): Promise<void> => {
    // A released reply needs more than one event-loop turn to settle.
    const turns = 10;

    for (let turn = 0; turn < turns; turn += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setImmediate(resolve); });
    }
};

const FilterCompilerConditionsConstants = {
    adguard: true,
    adguard_ext_chromium: true,
    adguard_ext_firefox: false,
    adguard_ext_edge: false,
    adguard_ext_safari: false,
    adguard_ext_opera: false,
    adguard_ext_android_cb: false,
};

describe('FiltersDownloader', () => {
    describe('resolveConditions with logical operators', () => {
        it.each([
            // Unspaced operators.
            { condition: 'adguard&&adguard_ext_chromium', expected: ['||example.com^'] },
            { condition: 'adguard&&adguard_ext_firefox', expected: [] },
            { condition: 'adguard||unknown_platform', expected: ['||example.com^'] },
            { condition: 'adguard_ext_firefox||unknown_platform', expected: [] },
            // Spaced operators.
            { condition: 'adguard && adguard_ext_chromium', expected: ['||example.com^'] },
            { condition: 'adguard && adguard_ext_firefox', expected: [] },
            { condition: 'adguard || unknown_platform', expected: ['||example.com^'] },
            { condition: 'adguard_ext_firefox || unknown_platform', expected: [] },
            // Mixed unspaced operators. `||` has a lower precedence than `&&`.
            { condition: 'adguard&&adguard_ext_chromium||unknown_platform', expected: ['||example.com^'] },
            { condition: 'adguard_ext_firefox&&adguard||adguard_ext_chromium', expected: ['||example.com^'] },
            { condition: 'adguard||adguard_ext_firefox&&unknown_platform', expected: ['||example.com^'] },
            { condition: 'adguard_ext_firefox||adguard_ext_opera&&unknown_platform', expected: [] },
            // Unspaced operators with the `!` operand.
            { condition: '!adguard_ext_firefox&&adguard', expected: ['||example.com^'] },
            { condition: '!adguard||adguard_ext_chromium', expected: ['||example.com^'] },
        ])('resolves `!#if $condition` to the expected result', ({ condition, expected }) => {
            const rules = [
                `!#if ${condition}`,
                '||example.com^',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toEqual(expected);
        });

        it('resolves an unspaced `&&` inside brackets', () => {
            const trueRules = [
                '!#if (adguard&&adguard_ext_chromium)||unknown_platform',
                '||example.com^',
                '!#endif',
            ];
            const falseRules = [
                '!#if (adguard&&adguard_ext_firefox)||unknown_platform',
                '||example.com^',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                trueRules,
                FilterCompilerConditionsConstants,
            )).toEqual(['||example.com^']);
            expect(FiltersDownloader.resolveConditions(
                falseRules,
                FilterCompilerConditionsConstants,
            )).toEqual([]);
        });
    });

    describe('resolveConditions with nested conditions', () => {
        it.each([
            { outer: 'adguard', inner: 'adguard_ext_chromium', expected: ['inner_rule', 'outer_true_rule'] },
            { outer: 'adguard', inner: 'adguard_ext_firefox', expected: ['outer_true_rule'] },
            { outer: 'adguard_ext_firefox', inner: 'adguard_ext_chromium', expected: ['outer_false_rule'] },
            { outer: 'adguard_ext_firefox', inner: 'adguard_ext_firefox', expected: ['outer_false_rule'] },
        ])('resolves an outer `!#else` with `$outer` and `$inner`', ({ outer, inner, expected }) => {
            const rules = [
                `!#if ${outer}`,
                `!#if ${inner}`,
                'inner_rule',
                '!#endif',
                'outer_true_rule',
                '!#else',
                'outer_false_rule',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toEqual(expected);
        });

        it.each([
            { inner: 'adguard_ext_chromium', expected: ['nested_true_rule', 'outer_true_rule'] },
            { inner: 'adguard_ext_firefox', expected: ['nested_false_rule', 'outer_true_rule'] },
        ])('does not use a nested `!#else` as the outer else for `$inner`', ({ inner, expected }) => {
            const rules = [
                '!#if adguard',
                `!#if ${inner}`,
                'nested_true_rule',
                '!#else',
                'nested_false_rule',
                '!#endif',
                'outer_true_rule',
                '!#else',
                'outer_false_rule',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toEqual(expected);
        });

        it.each([
            { outer: 'adguard', expected: ['first_rule'] },
            { outer: 'adguard_ext_firefox', expected: ['outer_false_rule'] },
        ])('resolves sibling `!#if` blocks with the outer condition `$outer`', ({ outer, expected }) => {
            const rules = [
                `!#if ${outer}`,
                '!#if adguard_ext_chromium',
                'first_rule',
                '!#endif',
                '!#if adguard_ext_firefox',
                'second_rule',
                '!#endif',
                '!#else',
                'outer_false_rule',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toEqual(expected);
        });

        it.each([
            { name: 'adguard', defined: { adguard: true }, expected: ['Z'] },
            { name: 'adguard_ext_firefox', defined: { adguard_ext_firefox: true }, expected: [] },
        ])('resolves the reported nested `!#if` case without an error for `$name`', ({ defined, expected }) => {
            const rules = [
                '!#if adguard_ext_firefox',
                '!#if adguard',
                'Y',
                '!#endif',
                '!#else',
                'Z',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(rules, defined)).toEqual(expected);
        });

        it.each([
            { condition: 'adguard', expected: ['true_rule'] },
            { condition: 'adguard_ext_firefox', expected: ['false_rule'] },
        ])('keeps the existing `!#else` handling for `!#if $condition`', ({ condition, expected }) => {
            const rules = [
                `!#if ${condition}`,
                'true_rule',
                '!#else',
                'false_rule',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toEqual(expected);
        });

        it.each([
            { inner: 'adguard_ext_chromium', expected: ['nested_true_rule', 'after_nested_rule'] },
            { inner: 'adguard_ext_firefox', expected: ['nested_false_rule', 'after_nested_rule'] },
        ])('keeps the existing `!#endif` handling for a nested `!#if` with `$inner`', ({ inner, expected }) => {
            const rules = [
                '!#if adguard',
                `!#if ${inner}`,
                'nested_true_rule',
                '!#else',
                'nested_false_rule',
                '!#endif',
                'after_nested_rule',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toEqual(expected);
        });

        it.each([
            { inner: 'adguard_ext_chromium', expected: ['inner_true_rule'] },
            { inner: 'adguard_ext_firefox', expected: ['inner_false_rule'] },
        ])('resolves a nested `!#if` in an `!#else` branch for `$inner`', ({ inner, expected }) => {
            const rules = [
                '!#if adguard_ext_firefox',
                'outer_true_rule',
                '!#else',
                `!#if ${inner}`,
                'inner_true_rule',
                '!#else',
                'inner_false_rule',
                '!#endif',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toEqual(expected);
        });

        it.each([
            { deepest: 'adguard_ext_chromium', expected: ['depth_3_true_rule', 'depth_2_rule', 'outer_true_rule'] },
            { deepest: 'adguard_ext_edge', expected: ['depth_3_false_rule', 'depth_2_rule', 'outer_true_rule'] },
        ])('resolves depth 3 nesting with `$deepest`', ({ deepest, expected }) => {
            const rules = [
                '!#if adguard',
                '!#if adguard_ext_chromium',
                `!#if ${deepest}`,
                'depth_3_true_rule',
                '!#else',
                'depth_3_false_rule',
                '!#endif',
                'depth_2_rule',
                '!#endif',
                'outer_true_rule',
                '!#else',
                'outer_false_rule',
                '!#endif',
            ];

            expect(FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toEqual(expected);
        });
    });

    describe('resolveConditions with empty operands', () => {
        it.each([
            // Trailing operators.
            'adguard||',
            'adguard&&',
            'adguard ||',
            'adguard &&',
            // Leading operators.
            '||adguard',
            '&&adguard',
            '|| adguard',
            '&& adguard',
            // Trailing operators with a false or unknown left operand.
            'adguard_ext_firefox||',
            'adguard_ext_firefox&&',
            'unknown_platform||',
            'unknown_platform&&',
            'adguard_ext_firefox ||',
            'adguard_ext_firefox &&',
            'unknown_platform ||',
            'unknown_platform &&',
            // Operands after bracket replacement and behind `!`.
            '(adguard||)',
            '(adguard)||',
            'adguard||(!)',
            '!adguard||',
            'adguard||( )',
        ])('throws on an empty operand in `!#if %s`', (condition) => {
            const directive = `!#if ${condition}`;
            const rules = [
                directive,
                '||example.com^',
                '!#endif',
            ];
            const errorDetails = [`Invalid directives: Empty condition '${directive}'`];

            expect(() => FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('includes the directive and the context in the error message', () => {
            const rules = [
                'always_included_rule',
                '||example.com',
                '!#if adguard||',
                '||example.org^',
                '!#endif',
            ];
            const errorDetails = [
                "Invalid directives: Empty condition '!#if adguard||'",
                'Context:',
                '\talways_included_rule',
                '\t||example.com',
                '\t!#if adguard||',
            ];

            expect(() => FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('includes the filter URL in an empty condition error', async () => {
            nock('http://localhost:3000')
                .get('/fixtures/empty-condition/filter.txt')
                .reply(200, '!#if adguard||\n||example.com^\n!#endif', {
                    'Content-Type': 'text/plain',
                });

            const error = await FiltersDownloader.download(
                'http://localhost:3000/fixtures/empty-condition/filter.txt',
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message)
                .toContain("URL: 'http://localhost:3000/fixtures/empty-condition'");
        });
    });

    describe('compile() rejects directive errors instead of throwing', () => {
        it('returns a promise for an invalid directive', async () => {
            let result: Promise<string[]> | undefined;

            expect(() => {
                result = FiltersDownloader.compile(
                    ['!#endif'],
                    undefined,
                    FilterCompilerConditionsConstants,
                );
            }).not.toThrow();

            expect(result).toBeInstanceOf(Promise);
            await expect(result).rejects
                .toThrowError("Found unexpected condition end: '!#endif'");
        });

        it.each([
            {
                name: 'unexpected condition end',
                rules: ['!#endif'],
                message: "Found unexpected condition end: '!#endif'",
            },
            {
                name: 'empty condition',
                rules: ['!#if adguard||', 'x', '!#endif'],
                message: "Invalid directives: Empty condition '!#if adguard||'",
            },
            {
                name: 'incorrect brackets',
                rules: ['!#if (adguard', 'x', '!#endif'],
                message: "Invalid directives: Incorrect brackets '!#if (adguard'",
            },
            {
                name: 'unexpected condition else branch',
                rules: ['!#else', 'x'],
                message: "Found unexpected condition else branch: '!#else'",
            },
        ])('rejects on $name through catch() and try/catch', async ({ rules, message }) => {
            const catchError = await FiltersDownloader.compile(
                rules,
                undefined,
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect(catchError).toBeInstanceOf(Error);
            expect((catchError as Error).message).toContain(message);

            let tryCatchError: unknown;
            try {
                await FiltersDownloader.compile(
                    rules,
                    undefined,
                    FilterCompilerConditionsConstants,
                );
            } catch (e: unknown) {
                tryCatchError = e;
            }

            expect(tryCatchError).toBeInstanceOf(Error);
            expect((tryCatchError as Error).message).toContain(message);
        });

        it('resolves a valid condition as before', async () => {
            await expect(FiltersDownloader.compile(
                ['!#if adguard', '||example.com^', '!#endif'],
                undefined,
                FilterCompilerConditionsConstants,
            )).resolves.toEqual(['||example.com^']);
        });

        it('does not validate conditions without defined properties', async () => {
            await expect(FiltersDownloader.compile(['!#endif']))
                .resolves.toEqual(['!#endif']);
        });
    });

    describe('error message during `!#include` and condition directives resolving', () => {
        it('unexpected condition else branch', async () => {
            const rules = [
                'always_included_rule',
                '!#else',
                'if_adguard_included_rule',
            ];
            const errorDetails = [
                'Found unexpected condition else branch: \'!#else\'',
                'Context:',
                '\talways_included_rule',
                '\t!#else',
            ];
            expect(() => FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('unexpected condition end', async () => {
            const rules = [
                'always_included_rule',
                'if_adguard_included_rule',
                '!#endif',
            ];
            const errorDetails = [
                'Found unexpected condition end: \'!#endif\'',
                'Context:',
                '\talways_included_rule',
                '\tif_adguard_included_rule',
                '\t!#endif',
            ];
            expect(() => FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it.each([
            { name: 'the outer condition is true', defined: FilterCompilerConditionsConstants },
            { name: 'the outer condition is false', defined: { adguard_ext_firefox: true } },
        ])('reports a duplicate nested `!#else` when $name', ({ defined }) => {
            const rules = [
                '!#if adguard',
                '!#if adguard_ext_chromium',
                'v16',
                'v6',
                '!#else',
                '!#else',
                'v8',
                '!#endif',
                '!#else',
                'v97',
                '!#endif',
            ];
            const errorDetails = [
                "Found duplicate condition else branch: '!#else'",
                'Context:',
                '\tv16',
                '\tv6',
                '\t!#else',
                '\t!#else',
            ];
            expect(() => FiltersDownloader.resolveConditions(
                rules,
                defined,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it.each([
            { inner: 'adguard' },
            { inner: 'adguard_ext_firefox' },
        ])('reports a duplicate nested `!#else` in a taken `!#else` branch for `$inner`', ({ inner }) => {
            const rules = [
                '!#if adguard_ext_firefox',
                'outer_true_rule',
                '!#else',
                `!#if ${inner}`,
                'inner_true_rule',
                '!#else',
                '!#else',
                'inner_false_rule',
                '!#endif',
                '!#endif',
            ];
            const errorDetails = [
                "Found duplicate condition else branch: '!#else'",
                'Context:',
                `\t!#if ${inner}`,
                '\tinner_true_rule',
                '\t!#else',
                '\t!#else',
            ];
            expect(() => FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it.each([
            { name: 'the condition is true', defined: FilterCompilerConditionsConstants },
            { name: 'the condition is false', defined: { adguard_ext_firefox: true } },
        ])('reports a duplicate `!#else` in the block itself when $name', ({ defined }) => {
            const rules = [
                '!#if adguard',
                'true_rule',
                '!#else',
                'false_rule',
                '!#else',
                'lost_rule',
                '!#endif',
            ];
            const errorDetails = [
                "Found duplicate condition else branch: '!#else'",
                'Context:',
                '\ttrue_rule',
                '\t!#else',
                '\tfalse_rule',
                '\t!#else',
            ];
            expect(() => FiltersDownloader.resolveConditions(
                rules,
                defined,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('names the invalid `!#else` directive line and its context', () => {
            const rules = [
                'before_rule',
                '!#if adguard',
                'true_rule',
                '!#else extra',
                'false_rule',
                '!#endif',
            ];
            const errorDetails = [
                "Found invalid directive !#else '!#else extra'",
                'Context:',
                '\tbefore_rule',
                '\t!#if adguard',
                '\ttrue_rule',
                '\t!#else extra',
            ];
            expect(() => FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('reports an incorrect bracket without repeating the expression', () => {
            const rules = [
                'always_included_rule',
                '!#if (adguard',
                '||example.com^',
                '!#endif',
            ];
            const errorDetails = [
                "Invalid directives: Incorrect brackets '!#if (adguard'",
                'Context:',
                '\talways_included_rule',
                '\t!#if (adguard',
            ];
            expect(() => FiltersDownloader.resolveConditions(
                rules,
                FilterCompilerConditionsConstants,
            )).toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('failed to resolve the include directive', async () => {
            const nonExistentFilePath = path.resolve(__dirname, './resources/not_found_file.txt');
            const rules = [
                'always_included_rule',
                '||example.com',
                '||example.org',
                `!#include ${nonExistentFilePath}`,
            ];
            const errorDetails = [
                `Failed to resolve the include directive '!#include ${nonExistentFilePath}'`,
                'Context:',
                '\talways_included_rule',
                '\t||example.com',
                '\t||example.org',
                `\t!#include ${nonExistentFilePath}`,
                `\tENOENT: no such file or directory, open '${nonExistentFilePath}'`,
            ];
            await expect(FiltersDownloader.resolveIncludes(
                rules,
                undefined,
                FilterCompilerConditionsConstants,
            )).rejects.toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('redacts a scheme-less include target whose username contains an at sign', async () => {
            const target = 'email@example.com:secret@host/inc.txt';
            const error = await FiltersDownloader.resolveIncludes(
                [`!#include ${target}`],
                undefined,
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toContain('!#include host/inc.txt');
            expect((error as Error).message).not.toContain('secret');
            expect((error as Error).message).not.toContain('email@example.com');
        });

        it('failed to resolve the include directive without file path', async () => {
            const rules = [
                'always_included_rule',
                'included_rule',
                '||example.org^',
                '||example.com^',
                '!#include',
            ];
            const errorDetails = [
                'Failed to resolve the include directive \'!#include\'',
                'Context:',
                '\tincluded_rule',
                '\t||example.org^',
                '\t||example.com^',
                '\t!#include',
                '\tEISDIR: illegal operation on a directory, read',
            ];
            await expect(FiltersDownloader.resolveIncludes(
                rules,
                undefined,
                FilterCompilerConditionsConstants,
            )).rejects.toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('failed to resolve the include directive with 404 path', async () => {
            const rules = [
                'always_included_rule',
                '||example.org^',
                '!#include https://raw.githubusercontent.com/AdguardTeam/FiltersDownloader/test-resources/__test__/resources/blabla.txt',
                'if_adguard_included_rule',
                '||example.com^',
            ];
            const errorDetails = [
                'Failed to resolve the include directive \'!#include https://raw.githubusercontent.com/AdguardTeam/FiltersDownloader/test-resources/__test__/resources/blabla.txt\'',
                'Context:',
                '\talways_included_rule',
                '\t||example.org^',
                '\t!#include https://raw.githubusercontent.com/AdguardTeam/FiltersDownloader/test-resources/__test__/resources/blabla.txt',
                '\tResponse status for url https://raw.githubusercontent.com/AdguardTeam/FiltersDownloader/test-resources/__test__/resources/blabla.txt is invalid: 404',
            ];
            await expect(
                FiltersDownloader.compile(
                    rules,
                    undefined,
                    FilterCompilerConditionsConstants,
                ),
            ).rejects.toThrowError(new Error(mergeErrorDetails(errorDetails)));
        });

        it('does not include credentials in directive error messages', async () => {
            nock('http://localhost:3000')
                .get('/fixtures/credentials/filter.txt')
                .reply(200, '!#endif', { 'Content-Type': 'text/plain' });

            const url = 'http://user:password@localhost:3000/fixtures/credentials/filter.txt';
            const error = await FiltersDownloader.download(url, FilterCompilerConditionsConstants)
                .catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message)
                .toContain("URL: 'http://localhost:3000/fixtures/credentials'");
            expect((error as Error).message).not.toContain('password');
        });

        it('does not include credentials in an invalid url error message', async () => {
            const includeUrl = '!#include http://user:password@exa mple.org/filter.txt';

            const error = await FiltersDownloader.resolveIncludes(
                [includeUrl],
                'http://example.org',
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect((error as Error).message).toBe("Invalid url: 'http://exa mple.org/filter.txt'");
        });

        it('does not include credentials from a scheme-less include in an error message', async () => {
            const includePath = path.resolve(__dirname, './resources/adg-user:pass@example.org/missing.txt');
            const redactedPath = path.join(
                path.dirname(path.dirname(includePath)),
                'example.org',
                'missing.txt',
            );

            const error = await FiltersDownloader.resolveIncludes(
                [`!#include ${includePath}`],
                undefined,
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).not.toContain('adg-user:pass');
            expect((error as Error).message).toContain(redactedPath);
        });

        it('does not include credentials from a scheme-less include without a space', async () => {
            const includePath = path.resolve(__dirname, './resources/adg-user:pass@example.org/missing.txt');

            const error = await FiltersDownloader.resolveIncludes(
                [`!#include${includePath}`],
                undefined,
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('adg-user:pass');
        });

        it('does not include credentials from an include line in the context of a later error', async () => {
            let error: unknown;

            try {
                await FiltersDownloader.compile(
                    [
                        '!#include Adm1n:S3cretPwd@example.org/other.txt',
                        '!#endif',
                    ],
                    undefined,
                    FilterCompilerConditionsConstants,
                );
            } catch (e: unknown) {
                error = e;
            }

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toContain('Context:');
            expect((error as Error).message).toContain('!#include example.org/other.txt');
            expect(getErrorChainText(error)).not.toContain('S3cretPwd');
        });
    });

    describe('unhandled rejections', () => {
        afterEach(() => {
            nock.cleanAll();
        });

        it('does not leave an unhandled rejection when a later include fails', async () => {
            const host = 'http://example.org';
            const secondIncludeReply = createDeferred<[number, string]>();
            const scope = nock(host)
                .get('/missing-1.txt')
                .reply(404)
                .get('/missing-2.txt')
                // Hold the reply, so the test chooses when the second download ends.
                .reply(() => secondIncludeReply.promise);
            const tracker = trackUnhandledRejections();

            try {
                const rules = [
                    `!#include ${host}/missing-1.txt`,
                    `!#include ${host}/missing-2.txt`,
                ];

                const error = await FiltersDownloader.resolveIncludes(rules).catch((e: Error) => e);

                // The failing include stops the loop, so the second include is never requested.
                expect(scope.isDone()).toBe(false);
                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toBe(mergeErrorDetails([
                    `Failed to resolve the include directive '!#include ${host}/missing-1.txt'`,
                    `\tResponse status for url ${host}/missing-1.txt is invalid: 404`,
                ]));

                // Release the held reply. If an implementation started the second
                // download before the failure, its rejection is reported here.
                secondIncludeReply.resolve([404, '']);
                await flushPendingWork();

                expect(tracker.rejections).toEqual([]);
            } finally {
                secondIncludeReply.resolve([404, '']);
                await flushPendingWork();
                tracker.stop();
            }
        });

        it('stops at a failing include after the earlier includes resolve', async () => {
            const host = 'http://example.org';
            const lastIncludeReply = createDeferred<[number, string]>();
            const scope = nock(host)
                .get('/ok.txt')
                .reply(200, '||ok.com^', { 'Content-Type': 'text/plain' })
                .get('/missing.txt')
                .reply(404)
                .get('/never.txt')
                // Hold the reply, so the test chooses when the last download ends.
                .reply(() => lastIncludeReply.promise);
            const tracker = trackUnhandledRejections();

            try {
                const error = await FiltersDownloader.resolveIncludes([
                    `!#include ${host}/ok.txt`,
                    `!#include ${host}/missing.txt`,
                    `!#include ${host}/never.txt`,
                ]).catch((e: Error) => e);

                // The first include was fetched, and the failing one stopped the loop.
                const pendingMocks = scope.pendingMocks();
                expect(pendingMocks).toHaveLength(1);
                expect(pendingMocks[0]).toContain('/never.txt');
                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toBe(mergeErrorDetails([
                    `Failed to resolve the include directive '!#include ${host}/missing.txt'`,
                    'Context:',
                    `\t!#include ${host}/ok.txt`,
                    `\t!#include ${host}/missing.txt`,
                    `\tResponse status for url ${host}/missing.txt is invalid: 404`,
                ]));

                // Release the held reply. If an implementation started the last
                // download before the failure, its rejection is reported here.
                lastIncludeReply.resolve([404, '']);
                await flushPendingWork();

                expect(tracker.rejections).toEqual([]);
            } finally {
                lastIncludeReply.resolve([404, '']);
                await flushPendingWork();
                tracker.stop();
            }
        });
    });

    describe('a filter URL with credentials', () => {
        it('resolves a relative include with the same credentials', async () => {
            const authorization = `Basic ${Buffer.from('user:password').toString('base64')}`;
            const scope = nock('http://localhost:3000');

            scope
                .get('/fixtures/credentials/filter.txt')
                .matchHeader('Authorization', authorization)
                .reply(200, '!#include included.txt\n||example.org^', {
                    'Content-Type': 'text/plain',
                });
            scope
                .get('/fixtures/credentials/included.txt')
                .matchHeader('Authorization', authorization)
                .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

            const filter = await FiltersDownloader.download(
                'http://user:password@localhost:3000/fixtures/credentials/filter.txt',
                FilterCompilerConditionsConstants,
            );

            expect(filter).toEqual(['||included.com^', '||example.org^']);
            expect(scope.isDone()).toBe(true);
        });
    });

    describe('!#include path resolution', () => {
        const host = 'http://localhost:3000';
        const parentDirectory = '/fixtures/05_includes/dir2';
        const filterUrl = `${host}${parentDirectory}/filter.txt`;

        afterEach(() => {
            nock.cleanAll();
        });

        it('resolves a relative include in the same directory', async () => {
            const scope = nock(host)
                .get(`${parentDirectory}/filter.txt`)
                .reply(200, '||main.com^\n!#include inclusion.txt', { 'Content-Type': 'text/plain' })
                .get(`${parentDirectory}/inclusion.txt`)
                .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

            const filter = await FiltersDownloader.download(filterUrl);

            expect(filter).toEqual(['||main.com^', '||included.com^']);
            expect(scope.isDone()).toBe(true);
        });

        it('resolves a relative include from a URL without a path', async () => {
            const rootUrl = `${host}?list=a/b`;
            const scope = nock(host)
                .get('/?list=a/b')
                .reply(200, '||main.com^\n!#include inclusion.txt', { 'Content-Type': 'text/plain' })
                .get('/inclusion.txt')
                .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

            const filter = await FiltersDownloader.download(rootUrl);

            expect(filter).toEqual(['||main.com^', '||included.com^']);
            expect(scope.isDone()).toBe(true);
        });

        it('resolves a relative include in a subdirectory and nested includes in it', async () => {
            const scope = nock(host)
                .get(`${parentDirectory}/filter.txt`)
                .reply(200, '||main.com^\n!#include sub/inclusion.txt', { 'Content-Type': 'text/plain' })
                .get(`${parentDirectory}/sub/inclusion.txt`)
                .reply(200, '||included.com^\n!#include nested.txt', { 'Content-Type': 'text/plain' })
                .get(`${parentDirectory}/sub/nested.txt`)
                .reply(200, '||nested.com^', { 'Content-Type': 'text/plain' });

            const filter = await FiltersDownloader.download(filterUrl);

            expect(filter).toEqual(['||main.com^', '||included.com^', '||nested.com^']);
            expect(scope.isDone()).toBe(true);
        });

        it('ignores a relative include that escapes the parent directory', async () => {
            const scope = nock(host)
                .get(`${parentDirectory}/filter.txt`)
                .reply(200, '||main.com^\n!#include ../other/secret.txt\n||after.com^', {
                    'Content-Type': 'text/plain',
                });
            const secretScope = nock(host)
                .get('/fixtures/05_includes/other/secret.txt')
                .reply(200, '||secret.com^', { 'Content-Type': 'text/plain' });

            const filter = await FiltersDownloader.download(filterUrl);

            expect(filter).toEqual(['||main.com^', '||after.com^']);
            expect(scope.isDone()).toBe(true);
            expect(secretScope.isDone()).toBe(false);
        });

        it('resolves a root-absolute include inside the parent directory', async () => {
            const scope = nock(host)
                .get(`${parentDirectory}/filter.txt`)
                .reply(200, '||main.com^\n!#include /inclusion.txt', {
                    'Content-Type': 'text/plain',
                })
                .get(`${parentDirectory}/inclusion.txt`)
                .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

            const filter = await FiltersDownloader.download(filterUrl);

            expect(filter).toEqual(['||main.com^', '||included.com^']);
            expect(scope.isDone()).toBe(true);
        });

        it('ignores a root-absolute include that escapes the parent directory', async () => {
            const scope = nock(host)
                .get(`${parentDirectory}/filter.txt`)
                .reply(200, '||main.com^\n!#include /../secret.txt\n||after.com^', {
                    'Content-Type': 'text/plain',
                });
            const secretScope = nock(host)
                .get('/fixtures/05_includes/secret.txt')
                .reply(200, '||secret.com^', { 'Content-Type': 'text/plain' });

            const filter = await FiltersDownloader.download(filterUrl);

            expect(filter).toEqual(['||main.com^', '||after.com^']);
            expect(scope.isDone()).toBe(true);
            expect(secretScope.isDone()).toBe(false);
        });

        it('ignores percent-encoded parent-directory includes', async () => {
            const includePaths = [
                '%2e%2e/secret-1.txt',
                '.%2e/secret-2.txt',
                '%2e./secret-3.txt',
                '%2e%2e/secret-4.txt',
            ];
            const filterContent = [
                '||main.com^',
                ...includePaths.map((includePath) => `!#include ${includePath}`),
                '||after.com^',
            ].join('\n');

            const scope = nock(host)
                .get(`${parentDirectory}/filter.txt`)
                .reply(200, filterContent, { 'Content-Type': 'text/plain' });
            const secretScopes = includePaths.map((includePath) => nock(host)
                .get(`/fixtures/05_includes/${includePath.split('/')[1]}`)
                .reply(200, '||secret.com^', { 'Content-Type': 'text/plain' }));

            const filter = await FiltersDownloader.download(filterUrl);

            expect(filter).toEqual(['||main.com^', '||after.com^']);
            expect(scope.isDone()).toBe(true);
            expect(secretScopes.every((secretScope) => !secretScope.isDone())).toBe(true);
        });

        it('does not resolve an absolute URL from a different origin', async () => {
            const scope = nock(host)
                .get(`${parentDirectory}/filter.txt`)
                .reply(200, '||main.com^\n!#include https://example.org/inclusions.txt', {
                    'Content-Type': 'text/plain',
                });

            await expect(FiltersDownloader.download(filterUrl)).rejects.toThrow(Error);
            expect(scope.isDone()).toBe(true);
        });

        it('does not show credentials from a resolved include url in an error message', async () => {
            const includeTarget = 'sub/user:pass@example.org/missing.txt';
            const scope = nock(host)
                .get(`${parentDirectory}/${includeTarget}`)
                .reply(404);

            const error = await FiltersDownloader.resolveIncludes(
                [`!#include ${includeTarget}`],
                `${host}${parentDirectory}`,
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toContain('sub/example.org/missing.txt');
            expect(getErrorChainText(error)).not.toContain('user:pass');
            expect(scope.isDone()).toBe(true);
        });

        it('does not show credentials from a credentialed origin and a ./ target', async () => {
            const origin = `http://origin-user:origin-pass@localhost:3000${parentDirectory}`;
            const scope = nock(host)
                .get(`${parentDirectory}/adg:secret@example.net/missing.txt`)
                .reply(404);

            const error = await FiltersDownloader.resolveIncludes(
                ['!#include ./adg:secret@example.net/missing.txt'],
                origin,
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect(getErrorChainText(error)).not.toContain('origin-pass');
            expect(getErrorChainText(error)).not.toContain('adg:secret');
            expect(getErrorChainText(error)).toContain('example.net/missing.txt');
            expect(scope.isDone()).toBe(true);
        });

        it('does not show credentials from a resolved include origin in a nested error', async () => {
            const includeTarget = 'sub/user:pass@example.org/child.txt';
            const scope = nock(host)
                .get(`${parentDirectory}/filter.txt`)
                .reply(200, `||main.com^\n!#include ${includeTarget}`, {
                    'Content-Type': 'text/plain',
                })
                .get(`${parentDirectory}/${includeTarget}`)
                .reply(200, '!#endif', { 'Content-Type': 'text/plain' });

            const error = await FiltersDownloader
                .download(filterUrl, FilterCompilerConditionsConstants)
                .catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            const message = getErrorChainText(error);
            expect(message).not.toContain('user:pass');
            expect(message).toContain(
                `URL: '${host}${parentDirectory}/sub/example.org'`,
            );
            expect(scope.isDone()).toBe(true);
        });

        it('does not show credentials from an absolute include url with a userinfo in the path', async () => {
            const includeUrl = `${host}${parentDirectory}/sub/user:pass@example.org/missing.txt`;
            const scope = nock(host)
                .get(`${parentDirectory}/sub/user:pass@example.org/missing.txt`)
                .reply(404);

            const error = await FiltersDownloader.resolveIncludes(
                [`!#include ${includeUrl}`],
                undefined,
                FilterCompilerConditionsConstants,
            ).catch((e: Error) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toContain('sub/example.org/missing.txt');
            expect(getErrorChainText(error)).not.toContain('user:pass');
            expect(scope.isDone()).toBe(true);
        });

        describe('scheme-less userinfo target', () => {
            const username = 'adg-user';
            const password = 'S3cretPwd';
            const userinfoTarget = `${username}:${password}@example.org/filter.txt`;

            it('rejects a target from a URL origin without a request', async () => {
                const scope = nock(host)
                    .get(`${parentDirectory}/${userinfoTarget}`)
                    .reply(200, '||included.com^');

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${userinfoTarget}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include example.org/filter.txt');
                expect(getErrorChainText(error)).not.toContain(username);
                expect(getErrorChainText(error)).not.toContain(password);
                expect(scope.isDone()).toBe(false);
            });

            it('rejects a target from a local origin before it reads a file', async () => {
                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${userinfoTarget}`],
                    path.resolve(__dirname, './resources'),
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect(getErrorChainText(error)).not.toContain(username);
                expect(getErrorChainText(error)).not.toContain(password);
                expect(getErrorChainText(error)).not.toContain('ENOENT');
            });

            it('rejects a target with no origin', async () => {
                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${userinfoTarget}`],
                    undefined,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect(getErrorChainText(error)).not.toContain(username);
                expect(getErrorChainText(error)).not.toContain(password);
            });

            it('rejects a target with backslash separators from a URL origin', async () => {
                const target = 'adg_user:pass@example.org\\filter.txt';
                const scope = nock(host)
                    .get(`${parentDirectory}/${target.replace(/\\/g, '/')}`)
                    .reply(200, '||included.com^');

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect(getErrorChainText(error)).not.toContain('adg_user:pass');
                expect(scope.isDone()).toBe(false);
            });

            it('keeps userinfo in a later path segment as a path', async () => {
                const target = `sub/${userinfoTarget}`;
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(404);

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Failed to resolve the include directive');
                expect((error as Error).message).not.toContain('Invalid !#include target');
                expect(getErrorChainText(error)).not.toContain(username);
                expect(getErrorChainText(error)).not.toContain(password);
                expect(scope.isDone()).toBe(true);
            });

            it('rejects a target whose username contains an at sign and redacts it', async () => {
                const usernameWithAtSign = 'email@example.com';
                const secretPassword = 'S3cretPwd';
                const target = `${usernameWithAtSign}:${secretPassword}@host/inc.txt`;
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(200, '||included.com^');

                const error = await FiltersDownloader.resolveIncludes(
                    ['rule1', `!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include host/inc.txt');
                expect((error as Error).message).toContain('Context:');

                const chainText = getErrorChainText(error);
                expect(chainText).not.toContain(usernameWithAtSign);
                expect(chainText).not.toContain(secretPassword);
                expect(scope.isDone()).toBe(false);
            });

            it('rejects a target with an at sign in the username before the password separator', async () => {
                const usernameWithAtSign = 'report@example.org';
                const secretPassword = 'notes';
                const target = `${usernameWithAtSign}:${secretPassword}@2x.txt`;
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(200, '||included.com^');

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include 2x.txt');

                const chainText = getErrorChainText(error);
                expect(chainText).not.toContain(usernameWithAtSign);
                expect(chainText).not.toContain(secretPassword);
                expect(scope.isDone()).toBe(false);
            });

            it('rejects a target whose username contains an at sign and a password contains a space', async () => {
                const usernameWithAtSign = 'email@example.com';
                const passwordWithSpace = 'S3 cretPwd';
                const target = `${usernameWithAtSign}:${passwordWithSpace}@host/inc.txt`;
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(200, '||included.com^');

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include host/inc.txt');

                const chainText = getErrorChainText(error);
                expect(chainText).not.toContain(usernameWithAtSign);
                expect(chainText).not.toContain(passwordWithSpace);
                expect(chainText).not.toContain('cretPwd');
                expect(scope.isDone()).toBe(false);
            });

            it('rejects a target whose username contains an at sign and a password starts with a space', async () => {
                const usernameWithAtSign = 'email@example.com';
                const passwordWithLeadingSpace = ' S3cretPwd';
                const target = `${usernameWithAtSign}:${passwordWithLeadingSpace}@host/inc.txt`;
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(200, '||included.com^');

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include host/inc.txt');

                const chainText = getErrorChainText(error);
                expect(chainText).not.toContain(usernameWithAtSign);
                expect(chainText).not.toContain(passwordWithLeadingSpace.trim());
                expect(scope.isDone()).toBe(false);
            });

            it('rejects a target whose username contains an at sign and a password contains a hash sign', async () => {
                const usernameWithAtSign = 'email@example.com';
                const secretPassword = '2024#Secret1';
                const target = `${usernameWithAtSign}:${secretPassword}@example.org/filter.txt`;
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(200, '||included.com^');

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include example.org/filter.txt');

                const chainText = getErrorChainText(error);
                expect(chainText).not.toContain(usernameWithAtSign);
                expect(chainText).not.toContain(secretPassword);
                expect(chainText).not.toContain('Secret1');
                expect(scope.isDone()).toBe(false);
            });

            it('rejects a host-like username and a digit-first password and redacts it', async () => {
                const hostLikeUsername = 'first.last';
                const secretPassword = '2024#Secret1';
                const target = `${hostLikeUsername}:${secretPassword}@host/inc.txt`;
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(200, '||included.com^');

                const error = await FiltersDownloader.resolveIncludes(
                    ['rule1', `!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include host/inc.txt');
                expect((error as Error).message).toContain('Context:');

                const chainText = getErrorChainText(error);
                expect(chainText).not.toContain(hostLikeUsername);
                expect(chainText).not.toContain(secretPassword);
                expect(chainText).not.toContain('Secret1');
                expect(scope.isDone()).toBe(false);
            });

            it('redacts a username with an at sign in a later error context', async () => {
                const usernameWithAtSign = 'email@example.com';
                const secretPassword = 'S3cretPwd';
                const target = `${usernameWithAtSign}:${secretPassword}@example.org/other.txt`;
                let error: unknown;

                try {
                    await FiltersDownloader.compile(
                        [`!#include ${target}`, '!#endif'],
                        undefined,
                        FilterCompilerConditionsConstants,
                    );
                } catch (e: unknown) {
                    error = e;
                }

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Context:');
                expect((error as Error).message).toContain('!#include example.org/other.txt');

                const chainText = getErrorChainText(error);
                expect(chainText).not.toContain(usernameWithAtSign);
                expect(chainText).not.toContain(secretPassword);
            });

            it('keeps a local path whose file name contains an at sign', async () => {
                await withTempDirectory(async (directory) => {
                    const fileName = 'user@example.txt';
                    await fs.writeFile(path.join(directory, fileName), '||included.com^');

                    const filter = await FiltersDownloader.resolveIncludes(
                        [`!#include ${fileName}`],
                        directory,
                        FilterCompilerConditionsConstants,
                    );

                    expect(filter).toEqual(['||included.com^']);
                });
            });

            it('keeps an at sign without a userinfo colon as a path', async () => {
                const scope = nock(host)
                    .get(`${parentDirectory}/file@2x.txt`)
                    .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

                const filter = await FiltersDownloader.resolveIncludes(
                    ['!#include file@2x.txt'],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                );

                expect(filter).toEqual(['||included.com^']);
                expect(scope.isDone()).toBe(true);
            });

            it('rejects an at sign before a later colon in the first segment and redacts it', async () => {
                const target = 'a@b:c@d.txt';
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include d.txt');

                const chainText = getErrorChainText(error);
                expect(chainText).not.toContain('a@b');
                expect(chainText).not.toContain('c@d');
                expect(scope.isDone()).toBe(false);
            });

            it('resolves a target whose query contains a userinfo shape', async () => {
                const target = 'inclusion.txt?ts=2024-01-01T10:00:00Z&contact=admin@example.org';
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

                const filter = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                );

                expect(filter).toEqual(['||included.com^']);
                expect(scope.isDone()).toBe(true);
            });

            it('keeps a path at sign when the query has a colon and an at sign', async () => {
                const target = 'file@2x.txt?u=a:b@c';
                const scope = nock(host)
                    .get(`${parentDirectory}/${target}`)
                    .reply(404);

                const error = await FiltersDownloader.resolveIncludes(
                    [`!#include ${target}`],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Failed to resolve the include directive');
                expect(getErrorChainText(error)).toContain(`!#include ${target}`);
                expect(scope.isDone()).toBe(true);
            });

            it('resolves a target whose fragment contains a userinfo shape', async () => {
                const scope = nock(host)
                    .get(`${parentDirectory}/inclusion.txt`)
                    .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

                const filter = await FiltersDownloader.resolveIncludes(
                    ['!#include inclusion.txt#user:pass@example.org'],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                );

                expect(filter).toEqual(['||included.com^']);
                expect(scope.isDone()).toBe(true);
            });

            it('keeps a Windows path target with an at sign for a URL origin', async () => {
                const filter = await FiltersDownloader.resolveIncludes(
                    ['!#include C:\\filters\\file@2x.txt'],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                );

                expect(filter).toEqual([]);
            });

            it('rejects a drive-relative userinfo target and redacts it', async () => {
                const error = await FiltersDownloader.resolveIncludes(
                    ['!#include C:file@2x.txt'],
                    `${host}${parentDirectory}`,
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Invalid !#include target');
                expect((error as Error).message).toContain('!#include 2x.txt');
                expect(getErrorChainText(error)).not.toContain('file@2x');
            });
        });
    });

    describe('cyclic !#include detection', () => {
        const fixtureDirectory = path.resolve(__dirname, './fixtures/10_cyclic_includes');

        beforeAll(async () => {
            await server.start();
        });

        afterAll(async () => {
            await server.stop();
        });

        /**
         * Returns the URL of an external cyclic include fixture.
         *
         * @param fileName Fixture file name.
         *
         * @returns Absolute URL of the fixture.
         */
        const externalUrl = (fileName: string): string => new URL(
            `./fixtures/10_cyclic_includes/external/${fileName}`,
            server.baseUrl(),
        ).toString();

        describe('external includes', () => {
            afterEach(() => {
                nock.cleanAll();
            });

            it.each([
                {
                    name: 'relative self include',
                    fileName: 'self.txt',
                    directive: '!#include self.txt',
                },
                {
                    name: 'root-absolute self include',
                    fileName: 'self-absolute.txt',
                    directive: '!#include /self-absolute.txt',
                },
            ])('rejects a $name before the repeated download', async ({ fileName, directive }) => {
                const error = await FiltersDownloader.download(externalUrl(fileName))
                    .catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                const { message } = error as Error;
                expect(message.startsWith(`Cyclic include detected '${directive}'`)).toBe(true);
                expect(message).toContain("URL: '");
                expect(message).toContain('Context:');
                expect(message).toContain('10_cyclic_includes/external');
            });

            it('rejects an absolute self include', async () => {
                const host = 'http://localhost:3000';
                const url = `${host}/fixtures/10_cyclic_includes/external/self-absolute-url.txt`;
                const scope = nock(host)
                    .get('/fixtures/10_cyclic_includes/external/self-absolute-url.txt')
                    .reply(200, `||external-self-absolute-url.com^\n!#include ${url}`, {
                        'Content-Type': 'text/plain',
                    });

                const error = await FiltersDownloader.download(url).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message.startsWith('Cyclic include detected')).toBe(true);
                expect(scope.isDone()).toBe(true);
            });

            it('canonicalizes a root URL before the first include', async () => {
                const host = 'https://example.org';
                const url = `${host}:443/f.txt`;
                const scope = nock(host)
                    .get('/f.txt')
                    .reply(200, '||canonical-root.com^\n!#include f.txt', {
                        'Content-Type': 'text/plain',
                    });

                const error = await FiltersDownloader.download(url).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message.startsWith('Cyclic include detected')).toBe(true);
                expect(scope.isDone()).toBe(true);
            });

            it.each([
                'https://example.org:443/f.txt',
                'https://EXAMPLE.org/f.txt',
            ])('canonicalizes an absolute include target %s', async (directive) => {
                const host = 'https://example.org';
                const url = `${host}/f.txt`;
                let requestCount = 0;
                const scope = nock(host)
                    .persist()
                    .get('/f.txt')
                    .reply(() => {
                        requestCount += 1;

                        return [200, `||canonical-absolute.com^\n!#include ${directive}`, {
                            'Content-Type': 'text/plain',
                        }];
                    });

                const error = await FiltersDownloader.download(url).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect(requestCount).toBe(1);
                expect((error as Error).message.startsWith('Cyclic include detected')).toBe(true);
                expect(scope.isDone()).toBe(true);
            });

            it('rejects a relative self include before the repeated download', async () => {
                const host = 'http://localhost:3000';
                const url = `${host}/fixtures/10_cyclic_includes/external/self.txt`;
                let requestCount = 0;
                const scope = nock(host)
                    .persist()
                    .get('/fixtures/10_cyclic_includes/external/self.txt')
                    .reply(() => {
                        requestCount += 1;

                        return [200, '||external-self.com^\n!#include self.txt', {
                            'Content-Type': 'text/plain',
                        }];
                    });

                const error = await FiltersDownloader.download(url).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect(requestCount).toBe(1);
                expect((error as Error).message.startsWith('Cyclic include detected')).toBe(true);
                expect(scope.isDone()).toBe(true);
            });

            it('rejects a mutual include', async () => {
                const error = await FiltersDownloader.download(externalUrl('mutual-a.txt'))
                    .catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect(getErrorChainText(error)).toContain('Cyclic include detected');
            });

            it('resolves a file included in two sibling branches twice', async () => {
                const filter = await FiltersDownloader.download(externalUrl('sibling.txt'));

                expect(filter).toEqual([
                    '||external-sibling.com^',
                    '||external-left.com^',
                    '||external-shared.com^',
                    '||external-right.com^',
                    '||external-shared.com^',
                ]);
            });
        });

        describe('local includes', () => {
            it.each([
                {
                    name: 'relative self include',
                    fileName: 'self.txt',
                    directive: '!#include self.txt',
                },
                {
                    name: 'root-absolute self include',
                    fileName: 'self-absolute.txt',
                    directive: '!#include /self-absolute.txt',
                },
            ])('rejects a $name before the repeated read', async ({ fileName, directive }) => {
                const url = path.join(fixtureDirectory, 'local', fileName);
                const error = await FiltersDownloader.download(url).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message
                    .startsWith(`Cyclic include detected '${directive}'`)).toBe(true);
            });

            it('rejects a mutual include', async () => {
                const url = path.join(fixtureDirectory, 'local', 'mutual-a.txt');
                const error = await FiltersDownloader.download(url).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect(getErrorChainText(error)).toContain('Cyclic include detected');
            });

            it('rejects a cycle in compile()', async () => {
                await expect(FiltersDownloader.compile(
                    ['!#include mutual-a.txt'],
                    path.join(fixtureDirectory, 'local'),
                )).rejects.toThrow('Cyclic include detected');
            });

            it('rejects a self include from a `file:` URL root', async () => {
                await withTempDirectory(async (directory) => {
                    const filterPath = path.join(directory, 'rules.txt');
                    await fs.writeFile(filterPath, '||file-root.com^\n!#include rules.txt');

                    await expect(FiltersDownloader.download(pathToFileURL(filterPath).href))
                        .rejects.toThrow(/^Cyclic include detected/);
                });
            });

            it('rejects a self include from a Windows root', async () => {
                mockFs({
                    'C:\\filters\\rules.txt': '||windows-root.com^\n!#include rules.txt',
                });

                try {
                    await expect(FiltersDownloader.download('C:\\filters\\rules.txt'))
                        .rejects.toThrow(/^Cyclic include detected/);
                } finally {
                    mockFs.restore();
                }
            });
        });

        describe('downloadWithRaw early returns', () => {
            afterEach(() => {
                nock.cleanAll();
            });

            it('resolves includes when the patch request is unacceptable', async () => {
                const host = 'http://localhost:3000';
                const url = `${host}/fixtures/patch-unacceptable/filter.txt`;
                const rawFilter = [
                    '! Diff-Path: patches/v1.0.0-s-1702460891-5.patch',
                    '||example.org^',
                    '!#if adguard',
                    '||condition-true.com^',
                    '!#endif',
                    '!#if adguard_ext_safari',
                    '||condition-false.com^',
                    '!#endif',
                    '!#include included.txt',
                ].join('\n');
                const patchScope = nock(host)
                    .get('/fixtures/patch-unacceptable/patches/v1.0.0-s-1702460891-5.patch')
                    .reply(500);
                const includeScope = nock(host)
                    .get('/fixtures/patch-unacceptable/included.txt')
                    .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

                const result = await FiltersDownloader.downloadWithRaw(url, {
                    rawFilter,
                    definedExpressions: { adguard: true },
                });

                expect(result.isPatchUpdateFailed).toBe(true);
                expect(result.filter).toEqual([
                    '! Diff-Path: patches/v1.0.0-s-1702460891-5.patch',
                    '||example.org^',
                    '||condition-true.com^',
                    '||included.com^',
                ]);
                expect(patchScope.isDone()).toBe(true);
                expect(includeScope.isDone()).toBe(true);
            });

            it('resolves includes when the patch does not change the filter', async () => {
                const host = 'http://localhost:3000';
                const url = `${host}/fixtures/patch-unchanged/filter.txt`;
                const rawFilter = [
                    '! Diff-Path: patches/v1.0.1-s-1702460925-5.patch',
                    '||example.org^',
                    '!#include included.txt',
                ].join('\n');
                const patchScope = nock(host)
                    .get('/fixtures/patch-unchanged/patches/v1.0.1-s-1702460925-5.patch')
                    .reply(204);
                const includeScope = nock(host)
                    .get('/fixtures/patch-unchanged/included.txt')
                    .reply(200, '||included.com^', { 'Content-Type': 'text/plain' });

                const result = await FiltersDownloader.downloadWithRaw(url, { rawFilter });

                expect(result.filter).toEqual([
                    '! Diff-Path: patches/v1.0.1-s-1702460925-5.patch',
                    '||example.org^',
                    '||included.com^',
                ]);
                expect(patchScope.isDone()).toBe(true);
                expect(includeScope.isDone()).toBe(true);
            });

            it('rejects a self include when the patch request is unacceptable', async () => {
                const host = 'http://localhost:3000';
                const url = `${host}/fixtures/patch-unacceptable/filter.txt`;
                const rawFilter = [
                    '! Diff-Path: patches/v1.0.0-s-1702460891-5.patch',
                    '||example.org^',
                    '!#include filter.txt',
                ].join('\n');
                let repeatedRequestCount = 0;
                const patchScope = nock(host)
                    .get('/fixtures/patch-unacceptable/patches/v1.0.0-s-1702460891-5.patch')
                    .reply(500);
                nock(host)
                    .persist()
                    .get('/fixtures/patch-unacceptable/filter.txt')
                    .reply(() => {
                        repeatedRequestCount += 1;

                        return [200, rawFilter, { 'Content-Type': 'text/plain' }];
                    });

                const error = await FiltersDownloader.downloadWithRaw(url, { rawFilter })
                    .catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message.startsWith('Cyclic include detected')).toBe(true);
                expect(patchScope.isDone()).toBe(true);
                expect(repeatedRequestCount).toBe(0);
            });

            it('rejects a self include when the patch does not change the filter', async () => {
                const host = 'http://localhost:3000';
                const url = `${host}/fixtures/patch-unchanged/filter.txt`;
                const rawFilter = [
                    '! Diff-Path: patches/v1.0.1-s-1702460925-5.patch',
                    '||example.org^',
                    '!#include filter.txt',
                ].join('\n');
                let repeatedRequestCount = 0;
                const patchScope = nock(host)
                    .get('/fixtures/patch-unchanged/patches/v1.0.1-s-1702460925-5.patch')
                    .reply(204);
                nock(host)
                    .persist()
                    .get('/fixtures/patch-unchanged/filter.txt')
                    .reply(() => {
                        repeatedRequestCount += 1;

                        return [200, rawFilter, { 'Content-Type': 'text/plain' }];
                    });

                const error = await FiltersDownloader.downloadWithRaw(url, { rawFilter })
                    .catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message.startsWith('Cyclic include detected')).toBe(true);
                expect(patchScope.isDone()).toBe(true);
                expect(repeatedRequestCount).toBe(0);
            });
        });

        describe('downloadWithRaw()', () => {
            it('rejects a cycle in the force path', async () => {
                await expect(FiltersDownloader.downloadWithRaw(
                    externalUrl('self.txt'),
                    { force: true },
                )).rejects.toThrow(/^Cyclic include detected/);
            });

            it('rejects a cycle after a patch is applied', async () => {
                const url = new URL(
                    './fixtures/10_cyclic_includes/patch/filter.txt',
                    server.baseUrl(),
                ).toString();
                const previousRawFilter = await fs.readFile(
                    path.resolve(fixtureDirectory, './patch/filter_v1.0.0.txt'),
                    'utf-8',
                );

                const error = await FiltersDownloader.downloadWithRaw(url, {
                    rawFilter: previousRawFilter,
                }).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message.startsWith('Cyclic include detected')).toBe(true);
            });
        });
    });

    describe('downloadWithRaw', () => {
        describe('applies patches', () => {
            beforeAll(async () => {
                await server.start();
            });

            afterAll(async () => {
                await server.stop();
            });

            it('applies patches', async () => {
                const basePath = server.baseUrl();
                const url = new URL('./fixtures/01_simple/filter.txt', basePath).toString();
                const prevFilter = await fs.readFile(
                    path.resolve(__dirname, './fixtures/01_simple/filter_v1.0.0.txt'),
                    'utf-8',
                );
                const curFilter = await fs.readFile(
                    path.resolve(__dirname, './fixtures/01_simple/filter.txt'),
                    'utf-8',
                );
                const { filter, rawFilter } = await FiltersDownloader.downloadWithRaw(url, { rawFilter: prevFilter });
                expect(filter).toEqual(curFilter.trim().split(/[\r\n]+/));
                // since there are no any includes, they are the same
                expect(rawFilter).toEqual(curFilter);
            });

            it('applies conditions after patches', async () => {
                const basePath = server.baseUrl();
                const url = new URL('./fixtures/02_includes/filter.txt', basePath).toString();
                const prevFilter = await fs.readFile(
                    path.resolve(__dirname, './fixtures/02_includes/filter_v1.0.0.txt'),
                    'utf-8',
                );
                const { filter, rawFilter } = await FiltersDownloader.downloadWithRaw(url, { rawFilter: prevFilter });
                const expectedFilter = [
                    '! Title: Diff Updates Simple Example List',
                    '! Version: v1.0.2',
                    '! Diff-Path: patches/v1.0.1-s-1702460925-5.patch',
                    '||example.net^',
                    '||included.com^',
                ];
                const expectedRawFilter = `! Title: Diff Updates Simple Example List
! Version: v1.0.2
! Diff-Path: patches/v1.0.1-s-1702460925-5.patch
||example.net^
!#include ./filter_2.txt`;
                expect(filter).toEqual(expectedFilter);
                expect(rawFilter).toEqual(expectedRawFilter);
            });
        });
        describe('force', () => {
            it('fetches only once when force is used', async () => {
                const basePath = 'http://localhost:3000';
                const url = new URL('./fixtures/02_includes/filter.txt', basePath).toString();

                // Setup Nock to intercept the request and count the number of times it's called
                const scope = nock(basePath)
                    .get('/fixtures/02_includes/filter.txt')
                    .once() // expecting it to be called only once
                    .replyWithFile(
                        200,
                        path.resolve(__dirname, './fixtures/02_includes/filter.txt'),
                        {
                            'Content-Type': 'text/plain',
                        },
                    );

                scope
                    .get('/fixtures/02_includes/filter_2.txt')
                    .once()
                    .replyWithFile(
                        200,
                        path.resolve(__dirname, './fixtures/02_includes/filter_2.txt'),
                        {
                            'Content-Type': 'text/plain',
                        },
                    );

                const { filter, rawFilter } = await FiltersDownloader.downloadWithRaw(url, { force: true });
                const expectedFilter = [
                    '! Title: Diff Updates Simple Example List',
                    '! Version: v1.0.2',
                    '! Diff-Path: patches/v1.0.1-s-1702460925-5.patch',
                    '||example.net^',
                    '||included.com^',
                ];
                const expectedRawFilter = `! Title: Diff Updates Simple Example List
! Version: v1.0.2
! Diff-Path: patches/v1.0.1-s-1702460925-5.patch
||example.net^
!#include filter_2.txt
`;
                expect(filter).toEqual(expectedFilter);
                expect(rawFilter).toEqual(expectedRawFilter);
                // Assert that each URL was fetched only once
                expect(scope.isDone()).toBe(true);
            });
        });
        describe('if no Diff-Path in the filter', () => {
            it('fetches only once when force is used', async () => {
                const basePath = 'http://localhost:3000';
                const url = new URL('./fixtures/03_no_patches/filter.txt', basePath).toString();

                // Setup Nock to intercept the request and count the number of times it's called
                const scope = nock(basePath)
                    .get('/fixtures/03_no_patches/filter.txt')
                    .once() // expecting it to be called only once
                    .replyWithFile(
                        200,
                        path.resolve(__dirname, './fixtures/03_no_patches/filter.txt'),
                        {
                            'Content-Type': 'text/plain',
                        },
                    );

                scope
                    .get('/fixtures/03_no_patches/filter_2.txt')
                    .once() // expecting it to be called only once
                    .replyWithFile(
                        200,
                        path.resolve(__dirname, './fixtures/03_no_patches/filter_2.txt'),
                        {
                            'Content-Type': 'text/plain',
                        },
                    );

                const prevRawFilter = await fs.readFile(
                    path.resolve(__dirname, './fixtures/03_no_patches/filter_v1.0.0.txt'),
                    'utf-8',
                );

                const { filter, rawFilter } = await FiltersDownloader.downloadWithRaw(
                    url,
                    {
                        force: false,
                        rawFilter: prevRawFilter,
                    },
                );
                const expectedFilter = [
                    '! Title: Simple Example List',
                    '! Version: v1.0.2',
                    '||example.net^',
                    '||included.com^',
                ];
                const expectedRawFilter = `! Title: Simple Example List
! Version: v1.0.2
||example.net^
!#include filter_2.txt
`;
                expect(filter).toEqual(expectedFilter);
                expect(rawFilter).toEqual(expectedRawFilter);
                // Assert that each URL was fetched only once
                expect(scope.isDone()).toBe(true);
            });
        });
        describe('does not adds diff path from the included filter', () => {
            it('removes diff path from included filter', async () => {
                const basePath = 'http://localhost:3000';
                const url = new URL('./fixtures/04_no_diff_path_for_included/filter.txt', basePath).toString();

                // Setup Nock to intercept the request and count the number of times it's called
                const scope = nock(basePath)
                    .get('/fixtures/04_no_diff_path_for_included/filter.txt')
                    .once() // expecting it to be called only once
                    .replyWithFile(
                        200,
                        path.resolve(__dirname, './fixtures/04_no_diff_path_for_included/filter.txt'),
                        {
                            'Content-Type': 'text/plain',
                        },
                    );

                scope
                    .get('/fixtures/04_no_diff_path_for_included/filter_2.txt')
                    .once() // expecting it to be called only once
                    .replyWithFile(
                        200,
                        path.resolve(__dirname, './fixtures/04_no_diff_path_for_included/filter_2.txt'),
                        {
                            'Content-Type': 'text/plain',
                        },
                    );

                const prevRawFilter = await fs.readFile(
                    path.resolve(__dirname, './fixtures/04_no_diff_path_for_included/filter_v1.0.0.txt'),
                    'utf-8',
                );

                const { filter, rawFilter } = await FiltersDownloader.downloadWithRaw(
                    url,
                    {
                        force: false,
                        rawFilter: prevRawFilter,
                    },
                );
                const expectedFilter = [
                    '! Title: Simple Example List',
                    '! Version: v1.0.2',
                    '||example.net^',
                    '! Title: Simple Filter 2',
                    '! Version: v1.0.0',
                    '||included2.com^',
                ];
                const expectedRawFilter = `! Title: Simple Example List
! Version: v1.0.2
||example.net^
!#include filter_2.txt
`;
                expect(filter).toEqual(expectedFilter);
                expect(rawFilter).toEqual(expectedRawFilter);
                // Assert that each URL was fetched only once
                expect(scope.isDone()).toBe(true);
            });

            it('removes consecutive diff paths from included filter', async () => {
                const basePath = 'http://localhost:3000';
                const fixtureDir = 'fixtures/05_consecutive_diff_path_for_included';
                const url = new URL(`./${fixtureDir}/filter.txt`, basePath).toString();

                const scope = nock(basePath)
                    .get(`/${fixtureDir}/filter.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter.txt`), {
                        'Content-Type': 'text/plain',
                    });

                scope
                    .get(`/${fixtureDir}/filter_2.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter_2.txt`), {
                        'Content-Type': 'text/plain',
                    });

                const prevRawFilter = await fs.readFile(
                    path.resolve(__dirname, `${fixtureDir}/filter_v1.0.0.txt`),
                    'utf-8',
                );

                const { filter } = await FiltersDownloader.downloadWithRaw(url, {
                    force: false,
                    rawFilter: prevRawFilter,
                });

                expect(filter).toEqual([
                    '! Title: Simple Example List',
                    '! Version: v1.0.2',
                    '||example.net^',
                    '! Title: Simple Filter 2',
                    '! Version: v1.0.0',
                    '||included2.com^',
                ]);
                expect(filter.some((line) => line.startsWith('! Diff-Path:'))).toBe(false);
                expect(scope.isDone()).toBe(true);
            });

            it('removes consecutive diff paths after many header lines from included filter', async () => {
                const basePath = 'http://localhost:3000';
                const fixtureDir = 'fixtures/06_diff_path_after_many_headers';
                const url = new URL(`./${fixtureDir}/filter.txt`, basePath).toString();

                const scope = nock(basePath)
                    .get(`/${fixtureDir}/filter.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter.txt`), {
                        'Content-Type': 'text/plain',
                    });

                scope
                    .get(`/${fixtureDir}/filter_2.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter_2.txt`), {
                        'Content-Type': 'text/plain',
                    });

                const prevRawFilter = await fs.readFile(
                    path.resolve(__dirname, `${fixtureDir}/filter_v1.0.0.txt`),
                    'utf-8',
                );

                const { filter } = await FiltersDownloader.downloadWithRaw(url, {
                    force: false,
                    rawFilter: prevRawFilter,
                });

                expect(filter).not.toContain('! Diff-Path: patches/scan-49.patch');
                expect(filter).not.toContain('! Diff-Path: patches/scan-50.patch');
                expect(filter.some((line) => line.startsWith('! Diff-Path:'))).toBe(false);
                expect(filter).toContain('||included-at-limit.com^');
                expect(filter).toHaveLength(53);
                expect(scope.isDone()).toBe(true);
            });

            it('removes diff path after fifty header lines from included filter', async () => {
                const basePath = 'http://localhost:3000';
                const fixtureDir = 'fixtures/07_diff_path_after_fifty_headers';
                const url = new URL(`./${fixtureDir}/filter.txt`, basePath).toString();

                const scope = nock(basePath)
                    .get(`/${fixtureDir}/filter.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter.txt`), {
                        'Content-Type': 'text/plain',
                    });

                scope
                    .get(`/${fixtureDir}/filter_2.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter_2.txt`), {
                        'Content-Type': 'text/plain',
                    });

                const prevRawFilter = await fs.readFile(
                    path.resolve(__dirname, `${fixtureDir}/filter_v1.0.0.txt`),
                    'utf-8',
                );

                const { filter } = await FiltersDownloader.downloadWithRaw(url, {
                    force: false,
                    rawFilter: prevRawFilter,
                });

                expect(filter).not.toContain('! Diff-Path: patches/after-fifty.patch');
                expect(filter.some((line) => line.startsWith('! Diff-Path:'))).toBe(false);
                expect(filter).toContain('||included-after-fifty.com^');
                expect(filter).toHaveLength(54);
                expect(scope.isDone()).toBe(true);
            });

            it('removes diff path after a user-agent line and a blank line from included filter', async () => {
                const basePath = 'http://localhost:3000';
                const fixtureDir = 'fixtures/08_diff_path_after_user_agent';
                const url = new URL(`./${fixtureDir}/filter.txt`, basePath).toString();

                const scope = nock(basePath)
                    .get(`/${fixtureDir}/filter.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter.txt`), {
                        'Content-Type': 'text/plain',
                    });

                scope
                    .get(`/${fixtureDir}/filter_2.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter_2.txt`), {
                        'Content-Type': 'text/plain',
                    });

                const prevRawFilter = await fs.readFile(
                    path.resolve(__dirname, `${fixtureDir}/filter_v1.0.0.txt`),
                    'utf-8',
                );

                const { filter } = await FiltersDownloader.downloadWithRaw(url, {
                    force: false,
                    rawFilter: prevRawFilter,
                });

                expect(filter).toEqual([
                    '! Title: Simple Example List',
                    '! Version: v1.0.2',
                    '||example.net^',
                    '[Adblock Plus 2.0]',
                    '! Title: Simple Filter 2',
                    // A whitespace-only line is the blank line that survives
                    // the split of the downloaded content into rules.
                    ' ',
                    '! Version: v1.0.0',
                    '||included2.com^',
                ]);
                expect(scope.isDone()).toBe(true);
            });

            it('keeps diff path after the first rule of included filter', async () => {
                const basePath = 'http://localhost:3000';
                const fixtureDir = 'fixtures/09_diff_path_after_first_rule';
                const url = new URL(`./${fixtureDir}/filter.txt`, basePath).toString();

                const scope = nock(basePath)
                    .get(`/${fixtureDir}/filter.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter.txt`), {
                        'Content-Type': 'text/plain',
                    });

                scope
                    .get(`/${fixtureDir}/filter_2.txt`)
                    .once()
                    .replyWithFile(200, path.resolve(__dirname, `${fixtureDir}/filter_2.txt`), {
                        'Content-Type': 'text/plain',
                    });

                const prevRawFilter = await fs.readFile(
                    path.resolve(__dirname, `${fixtureDir}/filter_v1.0.0.txt`),
                    'utf-8',
                );

                const { filter } = await FiltersDownloader.downloadWithRaw(url, {
                    force: false,
                    rawFilter: prevRawFilter,
                });

                expect(filter).toEqual([
                    '! Title: Simple Example List',
                    '! Version: v1.0.2',
                    '||example.net^',
                    '! Title: Simple Filter 2',
                    '||included-before-rule.com^',
                    '! Diff-Path: patches/after-rule.patch',
                    '||included-after-rule.com^',
                ]);
                expect(scope.isDone()).toBe(true);
            });
        });
        describe('URL with credentials', () => {
            it('downloads the full filter and sends the Authorization header', async () => {
                const basePath = 'http://localhost:3000';
                const url = 'http://user:password@localhost:3000/fixtures/01_simple/filter.txt';
                const authorization = `Basic ${Buffer.from('user:password').toString('base64')}`;

                const scope = nock(basePath)
                    .get('/fixtures/01_simple/filter.txt')
                    .matchHeader('Authorization', authorization)
                    .once()
                    .replyWithFile(
                        200,
                        path.resolve(__dirname, './fixtures/01_simple/filter.txt'),
                        { 'Content-Type': 'text/plain' },
                    );

                const prevFilter = await fs.readFile(
                    path.resolve(__dirname, './fixtures/01_simple/filter_v1.0.0.txt'),
                    'utf-8',
                );
                const curFilter = await fs.readFile(
                    path.resolve(__dirname, './fixtures/01_simple/filter.txt'),
                    'utf-8',
                );

                // The raw filter contains a Diff-Path, so a patch update would be
                // attempted without the credentials check.
                const { filter, rawFilter } = await FiltersDownloader.downloadWithRaw(
                    url,
                    { rawFilter: prevFilter },
                );

                expect(filter).toEqual(curFilter.trim().split(/[\r\n]+/));
                expect(rawFilter).toEqual(curFilter);
                expect(scope.isDone()).toBe(true);
            });
        });
    });

    describe('getFilterUrlOrigin', () => {
        it.each([
            {
                name: 'a POSIX path',
                url: '/filters/main.txt',
                expected: '/filters',
            },
            {
                name: 'a POSIX directory name containing a backslash',
                url: '/filters/a\\b.txt',
                expected: '/filters',
            },
            {
                name: 'a POSIX directory name containing a hash',
                url: '/filters/a#b/main.txt',
                expected: '/filters/a#b',
            },
            {
                name: 'a forward-slash Windows path',
                url: 'C:/filters/main.txt',
                expected: 'C:/filters',
            },
            {
                name: 'a backslash Windows path',
                url: 'C:\\filters\\main.txt',
                expected: 'C:\\filters',
            },
            {
                name: 'a Windows path with mixed separators',
                url: 'C:/filters\\main.txt',
                expected: 'C:/filters',
            },
            {
                name: 'a UNC path',
                url: '\\\\server\\share\\filters\\main.txt',
                expected: '\\\\server\\share\\filters',
            },
            {
                name: 'a Windows path with a trailing separator',
                url: 'C:\\filters\\',
                expected: 'C:\\filters',
            },
            {
                name: 'a file in a Windows drive root',
                url: 'C:\\rules.txt',
                expected: 'C:',
            },
            {
                name: 'a URL with a backslash in the query',
                url: 'https://example.org/filters/main.txt?v=1\\x',
                expected: 'https://example.org/filters',
            },
            {
                name: 'a URL with a backslash in the fragment',
                url: 'https://example.org/filters/main.txt#C:\\x',
                expected: 'https://example.org/filters',
            },
            {
                name: 'a URL with a slash in the query',
                url: 'https://example.org/filters/main.txt?v=1/x',
                expected: 'https://example.org/filters',
            },
            {
                name: 'a URL with a backslash in the path',
                url: 'https://example.org/filters\\main.txt',
                expected: 'https://example.org/filters',
            },
            {
                name: 'a URL without a path',
                url: 'https://example.org',
                expected: 'https://example.org',
            },
            {
                name: 'a URL without a path with a slash in the query',
                url: 'https://example.org?list=a/b',
                expected: 'https://example.org',
            },
            {
                name: 'a URL without a path with a slash in the fragment',
                url: 'https://example.org#list=a/b',
                expected: 'https://example.org',
            },
            {
                name: 'a protocol-relative URL without a path',
                url: '//example.org?list=a/b',
                expected: '//example.org',
            },
            {
                name: 'a protocol-relative URL with an explicit default port',
                url: '//example.org:80/filters/main.txt',
                expected: '//example.org:80/filters',
            },
            {
                name: 'a protocol-relative URL with an explicit default port and no path',
                url: '//example.org:80',
                expected: '//example.org:80',
            },
            {
                name: 'a URL-like local path with a scheme and no slashes',
                url: 'http:example.org/main.txt',
                expected: 'http:example.org',
            },
            {
                name: 'a file in the URL root',
                url: 'https://example.org/main.txt',
                expected: 'https://example.org',
            },
            {
                name: 'a file URL with a backslash in the query',
                url: 'file:///C:/filters/main.txt?v=1\\x',
                expected: 'file:///C:/filters',
            },
            {
                name: 'a path without a separator',
                url: 'main.txt',
                expected: '',
            },
            {
                name: 'an empty value',
                url: '',
                expected: '',
            },
        ])('returns the directory of $name', ({ url, expected }) => {
            expect(FiltersDownloader.getFilterUrlOrigin(url)).toBe(expected);
        });
    });

    describe('download local files', () => {
        afterEach(() => {
            // restore the file system
            mockFs.restore();
        });

        it('simple download from local source', async () => {
            // mock file system
            mockFs({
                'test/dir': {
                    'rules.txt': 'testrule',
                },
            });

            // compile the final list
            const list = await FiltersDownloader.download('test/dir/rules.txt');

            const expectedRules = [
                'testrule',
            ];

            expectedRules.forEach((rule) => {
                expect(list).toContain(rule);
            });
        });

        it('downloads and resolves includes from local source', async () => {
            // mock file system
            mockFs({
                'test/dir': {
                    'rules.txt': `example.com
!#include include.txt`,
                    'include.txt': 'first.include.com',
                },
            });

            // compile the final list
            const list = await FiltersDownloader.download('test/dir/rules.txt');

            const expectedRules = [
                'example.com',
                'first.include.com',
            ];

            expectedRules.forEach((rule) => {
                expect(list).toContain(rule);
            });
        });

        it('downloads and resolves nested includes from local source', async () => {
            // mock file system
            mockFs({
                'test/dir': {
                    'rules.txt': `example.com
!#include include1.txt`,
                    'include1.txt': `first.include.com
!#include include2.txt`,
                    'include2.txt': 'second.include.com',
                },
            });

            // compile the final list
            const list = await FiltersDownloader.download('test/dir/rules.txt');

            const expectedRules = [
                'example.com',
                'first.include.com',
                'second.include.com',
            ];

            expectedRules.forEach((rule) => {
                expect(list).toContain(rule);
            });
        });

        it.skipIf(process.platform === 'win32')(
            'resolves an include next to a URL-like local path with no slashes',
            async () => {
                mockFs({
                    'http:example.org/main.txt': `example.com
!#include include.txt`,
                    'http:example.org/include.txt': 'include.com',
                });

                const list = await FiltersDownloader.download('http:example.org/main.txt');

                expect(list).toEqual(['example.com', 'include.com']);
            },
        );

        it('downloads and resolves includes from a subdirectory of a local source', async () => {
            // mock file system
            mockFs({
                'test/dir': {
                    'rules.txt': `example.com
!#include sub/include.txt`,
                    sub: {
                        'include.txt': `sub.include.com
!#include nested.txt`,
                        'nested.txt': 'nested.include.com',
                    },
                },
            });

            // compile the final list
            const list = await FiltersDownloader.download('test/dir/rules.txt');

            expect(list).toEqual(['example.com', 'sub.include.com', 'nested.include.com']);
        });

        it('resolves a root-absolute local include inside the filter directory', async () => {
            // mock file system
            mockFs({
                'test/dir': {
                    'rules.txt': `example.com
!#include /include.txt`,
                    'include.txt': 'include.com',
                },
            });

            // compile the final list
            const list = await FiltersDownloader.download('test/dir/rules.txt');

            expect(list).toEqual(['example.com', 'include.com']);
        });

        it('ignores a local include that escapes the filter directory', async () => {
            // mock file system
            mockFs({
                'test/dir': {
                    'rules.txt': `example.com
!#include ../other/secret.txt
last.com`,
                },
                'test/other': {
                    'secret.txt': 'secret.com',
                },
            });

            // compile the final list
            const list = await FiltersDownloader.download('test/dir/rules.txt');

            expect(list).toEqual(['example.com', 'last.com']);
        });

        describe('backslash paths', () => {
            it('resolves a relative include from a backslash path', async () => {
                mockFs({
                    'C:\\filters\\rules.txt': `example.com
!#include include.txt`,
                    'C:\\filters\\include.txt': 'include.com',
                });

                const list = await FiltersDownloader.download('C:\\filters\\rules.txt');

                expect(list).toEqual(['example.com', 'include.com']);
            });

            it('keeps an absolute drive path target with an at sign as a path for a local origin', async () => {
                const error = await FiltersDownloader.resolveIncludes(
                    ['!#include C:\\filters\\file@2x.txt'],
                    'C:\\filters',
                    FilterCompilerConditionsConstants,
                ).catch((e: Error) => e);

                expect(error).toBeInstanceOf(Error);
                expect((error as Error).message).toContain('Failed to resolve the include directive');
                expect((error as Error).message).not.toContain('Invalid !#include target');
                expect((error as Error).message).toContain('ENOENT');
            });

            it('resolves a relative include in a subdirectory from a backslash path', async () => {
                mockFs({
                    'C:\\filters\\rules.txt': `example.com
!#include sub\\include.txt`,
                    'C:\\filters\\sub\\include.txt': 'include.com',
                });

                const list = await FiltersDownloader.download('C:\\filters\\rules.txt');

                expect(list).toEqual(['example.com', 'include.com']);
            });

            it('resolves a relative include from a backslash path in downloadWithRaw', async () => {
                mockFs({
                    'C:\\filters\\rules.txt': `example.com
!#include include.txt`,
                    'C:\\filters\\include.txt': 'include.com',
                });

                const { filter } = await FiltersDownloader.downloadWithRaw(
                    'C:\\filters\\rules.txt',
                    { force: true },
                );

                expect(filter).toEqual(['example.com', 'include.com']);
            });

            it('ignores a relative include that escapes a backslash path', async () => {
                mockFs({
                    'C:\\filters\\rules.txt': `example.com
!#include ..\\secret.txt
last.com`,
                    'C:\\secret.txt': 'secret.com',
                });

                const list = await FiltersDownloader.download('C:\\filters\\rules.txt');

                expect(list).toEqual(['example.com', 'last.com']);
            });

            it('resolves a relative include from a drive root', async () => {
                mockFs({
                    'C:\\rules.txt': `example.com
!#include include.txt`,
                    'C:/include.txt': 'include.com',
                });

                const list = await FiltersDownloader.download('C:\\rules.txt');

                expect(list).toEqual(['example.com', 'include.com']);
            });

            it('resolves a nested relative include from a drive-less backslash path', async () => {
                const include = `include.com
!#include deep\\nested.txt`;

                mockFs({
                    'dir\\filters\\rules.txt': `example.com
!#include sub\\include.txt`,
                    // Both spellings let the test reach the nested include when
                    // the origin join regresses to a forward slash.
                    'dir\\filters\\sub\\include.txt': include,
                    'dir\\filters/sub\\include.txt': include,
                    'dir\\filters\\sub\\deep\\nested.txt': 'nested.com',
                });

                const list = await FiltersDownloader.download('dir\\filters\\rules.txt');

                expect(list).toEqual(['example.com', 'include.com', 'nested.com']);
            });

            it('resolves an absolute file: include inside a backslash path source directory', async () => {
                mockFs({
                    'C:\\filters\\rules.txt': `example.com
!#include file:///C:/filters/include.txt`,
                    'C:\\filters\\include.txt': 'include.com',
                });

                const list = await FiltersDownloader.download('C:\\filters\\rules.txt');

                expect(list).toEqual(['example.com', 'include.com']);
            });

            it('ignores an absolute file: include outside a backslash path source directory', async () => {
                mockFs({
                    'C:\\filters\\rules.txt': `example.com
!#include file:///C:/secret.txt
last.com`,
                    'C:\\secret.txt': 'secret.com',
                });

                const list = await FiltersDownloader.download('C:\\filters\\rules.txt');

                expect(list).toEqual(['example.com', 'last.com']);
            });

            it('resolves an absolute file: include inside a UNC share', async () => {
                mockFs({
                    '\\\\server\\share\\filters\\rules.txt': `example.com
!#include file://server/share/filters/include.txt`,
                    '\\\\server\\share\\filters\\include.txt': 'include.com',
                });

                const list = await FiltersDownloader.download('\\\\server\\share\\filters\\rules.txt');

                expect(list).toEqual(['example.com', 'include.com']);
            });

            it('ignores an absolute file: include outside a UNC share', async () => {
                mockFs({
                    '\\\\server\\share\\filters\\rules.txt': `example.com
!#include file://server/share/secret.txt
last.com`,
                    '\\\\server\\share\\secret.txt': 'secret.com',
                });

                const list = await FiltersDownloader.download('\\\\server\\share\\filters\\rules.txt');

                expect(list).toEqual(['example.com', 'last.com']);
            });

            it('resolves an absolute file: include inside a backslash file: source directory', async () => {
                await withTempDirectory(async (directory) => {
                    const filterPath = path.join(directory, 'main.txt');
                    const includePath = path.join(directory, 'included.txt');
                    await fs.writeFile(
                        filterPath,
                        `||main.com^\n!#include ${pathToFileURL(includePath).href}`,
                    );
                    await fs.writeFile(includePath, '||included.com^');

                    const filterUrl = pathToFileURL(filterPath).href.replace(/\/([^/]+)$/, '\\$1');
                    const list = await FiltersDownloader.download(filterUrl);

                    expect(list).toEqual(['||main.com^', '||included.com^']);
                });
            });

            it('ignores an absolute file: include outside a backslash file: source directory', async () => {
                await withTempDirectory(async (directory) => {
                    const filterDirectory = path.join(directory, 'filters');
                    const filterPath = path.join(filterDirectory, 'main.txt');
                    const secretPath = path.join(directory, 'secret.txt');
                    await fs.mkdir(filterDirectory);
                    await fs.writeFile(
                        filterPath,
                        `||main.com^\n!#include ${pathToFileURL(secretPath).href}\n||last.com^`,
                    );
                    await fs.writeFile(secretPath, '||secret.com^');

                    const filterUrl = pathToFileURL(filterPath).href.replace(/\/([^/]+)$/, '\\$1');
                    const list = await FiltersDownloader.download(filterUrl);

                    expect(list).toEqual(['||main.com^', '||last.com^']);
                });
            });
        });

        it.skipIf(process.platform === 'win32')(
            'resolves an include next to a POSIX file name with a backslash',
            async () => {
                await withTempDirectory(async (directory) => {
                    const filterPath = path.join(directory, 'a\\b.txt');
                    const includePath = path.join(directory, 'include.txt');
                    await fs.writeFile(
                        filterPath,
                        `example.com
!#include include.txt`,
                    );
                    await fs.writeFile(includePath, 'include.com');

                    const list = await FiltersDownloader.download(filterPath);

                    expect(list).toEqual(['example.com', 'include.com']);
                });
            },
        );

        it.skipIf(process.platform === 'win32')(
            'resolves nested relative includes under a POSIX directory name with a backslash',
            async () => {
                await withTempDirectory(async (directory) => {
                    const origin = path.join(directory, 'a\\b');
                    const fixture = path.resolve(__dirname, './fixtures/05_backslash_origin');
                    await fs.cp(fixture, origin, { recursive: true });

                    const list = await FiltersDownloader.download(path.join(origin, 'filter.txt'));

                    expect(list).toEqual(['||main.com^', '||included.com^', '||nested.com^']);
                });
            },
        );

        it('resolves a relative include when the filter origin is null', async () => {
            // mock file system
            mockFs({
                'inclusion.txt': 'included.com',
            });

            const rules = ['example.com', '!#include inclusion.txt'];
            // Legacy JavaScript callers pass `null` to mean an unknown origin.
            const list = await FiltersDownloader.resolveIncludes(rules, null as unknown as string);

            expect(list).toEqual(['example.com', 'included.com']);
        });

        it('does not resolve include from different origin', async () => {
            // mock file system
            mockFs({
                'test/dir': {
                    'rules.txt': `example.com
!#include https://example.org/inclusions.txt`,
                },
            });

            await expect(async () => {
                await FiltersDownloader.download('test/dir/rules.txt');
            }).rejects.toThrow(Error);
        });

        it('downloads a filter from a root file: URL', async () => {
            await withTempDirectory(async (directory) => {
                const filterPath = path.join(directory, 'main.txt');
                await fs.writeFile(filterPath, '||main.com^');

                const list = await FiltersDownloader.download(pathToFileURL(filterPath).href);

                expect(list).toEqual(['||main.com^']);
            });
        });

        it('resolves an absolute file: include inside the filter directory', async () => {
            await withTempDirectory(async (directory) => {
                const filterPath = path.join(directory, 'main.txt');
                const includePath = path.join(directory, 'included.txt');
                await fs.writeFile(
                    filterPath,
                    `||main.com^\n!#include ${pathToFileURL(includePath).href}`,
                );
                await fs.writeFile(includePath, '||included.com^');

                const list = await FiltersDownloader.download(pathToFileURL(filterPath).href);

                expect(list).toEqual(['||main.com^', '||included.com^']);
            });
        });

        it('ignores an absolute file: include outside the filter directory', async () => {
            await withTempDirectory(async (directory) => {
                const filterDirectory = path.join(directory, 'filters');
                const filterPath = path.join(filterDirectory, 'main.txt');
                const secretPath = path.join(directory, 'secret.txt');
                await fs.mkdir(filterDirectory);
                await fs.writeFile(
                    filterPath,
                    `||main.com^\n!#include ${pathToFileURL(secretPath).href}\n||last.com^`,
                );
                await fs.writeFile(secretPath, '||secret.com^');

                const list = await FiltersDownloader.download(pathToFileURL(filterPath).href);

                expect(list).toEqual(['||main.com^', '||last.com^']);
            });
        });

        it('resolves relative file: includes with special characters in the name', async () => {
            const includes = [
                { name: 'hash#name.txt', rule: '||hash.com^' },
                { name: 'percent%name.txt', rule: '||percent.com^' },
            ];

            // A question mark is not a valid character in a Windows file name.
            if (process.platform !== 'win32') {
                includes.push({ name: 'question?name.txt', rule: '||question.com^' });
            }

            await withTempDirectory(async (directory) => {
                const filterPath = path.join(directory, 'main.txt');
                await fs.writeFile(
                    filterPath,
                    [
                        '||main.com^',
                        ...includes.map(({ name }) => `!#include ${name}`),
                    ].join('\n'),
                );
                await Promise.all(includes.map(({ name, rule }) => (
                    fs.writeFile(path.join(directory, name), rule)
                )));

                const list = await FiltersDownloader.download(pathToFileURL(filterPath).href);

                expect(list).toEqual([
                    '||main.com^',
                    ...includes.map(({ rule }) => rule),
                ]);
            });
        });

        it('treats a file:-prefixed relative name as a local path', async () => {
            mockFs({
                'file:notes.txt': '||relative.com^',
            });

            const list = await FiltersDownloader.download('file:notes.txt');

            expect(list).toEqual(['||relative.com^']);
        });

        it.each([
            'files://example.org/filter.txt',
            'filex://example.org/filter.txt',
        ])('requests a scheme that only starts with file as an external URL: %s', async (url) => {
            const error = await FiltersDownloader.download(url).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message).toBe(`Failed to request url '${url}'`);
        });
    });
});
