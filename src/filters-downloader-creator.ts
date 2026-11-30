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

import { DiffUpdater, UnacceptableResponseError } from '@adguard/diff-builder/diff-updater';
import { isValidChecksum } from './checksum';
import { throwError, getContext } from './helpers/logger';
import {
    ABSOLUTE_URL_REGEXP,
    parseUrlCredentials,
    stripKnownUrlCredentials,
    stripUrlCredentials,
} from './common/url';
import { resolveIncludePath, FILE_URL_REGEXP, FILE_URL_TARGET_REGEXP } from './common/include-path';

/**
 * The utility tool resolves preprocessor directives in filter content.
 *
 * Directives syntax:
 * - `!#if`, `!#endif` — filters maintainers can use these conditions to supply different rules
 *   depending on the ad blocker type.
 * - `condition` — just like in some popular programming languages, pre-processor conditions are based on constants
 *   declared by ad blockers. Ad blocker authors define on their own what exact constants do they declare.
 * - `!#include` — this directive allows to include contents of a specified file into the filter.
 *
 * Condition constants should be declared in FilterCompilerConditionsConstants.
 *
 * More details:
 * https://github.com/AdguardTeam/AdguardBrowserExtension/issues/917.
 */

import { type FileDownloadHeaders, type FileDownloadResult } from './common/types';

/**
 * An interface representing a file download wrapper with methods to retrieve
 * local and external files.
 *
 * @interface IFileDownloader
 */
interface IFileDownloader {
    getLocalFile: (url: string) => Promise<FileDownloadResult>,
    getExternalFile: (url: string) => Promise<FileDownloadResult>,
    getExternalFileHeaders?: (url: string) => Promise<FileDownloadHeaders | undefined>,
}

interface DownloadOptions {
    resolveDirectives: boolean,
    /**
     * These properties might be used in pre-processor directives (`#if`, etc.). They are used to resolve conditions.
     */
    definedExpressions?: DefinedExpressions,
    filterOrigin?: string,
    validateChecksum?: boolean,
    validateChecksumStrict?: boolean
    allowEmptyResponse?: boolean
}

/**
 * These options were added separately to the download method to support backward compatibility.
 */
interface LegacyDownloadOptions {
    validateChecksum?: boolean,
    validateChecksumStrict?: boolean
    allowEmptyResponse?: boolean,
}

/**
 * Options interface for the downloadWithRaw method.
 */
interface DownloadWithRawOptions {
    /**
     * A boolean flag that, when set to true, indicates that the filter
     * should be downloaded entirely from the server without applying differential patches. By default, false.
     */
    force?: boolean,
    /**
     * Filter before conditions and includes resolved, like it was downloaded from the server.
     * By default, undefined.
     */
    rawFilter?: string,
    /**
     * Compiler options to be applied while downloading the filter.
     * By default, undefined.
     */
    definedExpressions?: DefinedExpressions,

    /**
     * A boolean option for controlling the verbosity of logs. If true, it will log more detailed information during the
     * download process.
     * It is disabled (set to false) by default, but could be useful for troubleshooting and debugging.
     */
    verbose?: boolean

    /**
     * Option to run validation of checksum of the downloaded filter. If checksum was not found in the file, it will
     * not throw error unless validateChecksumStrict is set to true.
     */
    validateChecksum?: boolean

    /**
     * Whether checksum validation should throw error or no if checksum was not found in the file.
     * If it is true, it will throw error if checksum was not found in the file.
     */
    validateChecksumStrict?: boolean

    /**
     * A flag to allow an empty response.
     * By default, it is set to false and will throw an error if the response is empty.
     * If set to true, it will allow download file with an empty response.
     */
    allowEmptyResponse?: boolean
}

/**
 * This method downloads filter rules from a specified URL and applies the defined expressions to resolve conditions.
 */
interface DownloadInterface {
    (
        /**
         * The absolute URL from which the filter is to be downloaded.
         */
        url: string,
        /**
         * An object containing defined expressions for condition resolution.
         */
        definedExpressions?: DefinedExpressions,
        /**
         * The options/configuration to be applied while downloading the filter.
         */
        options?: LegacyDownloadOptions
    ): Promise<string[]>
}

/**
 * Downloads filter rules from a specified URL, and returns both the processed filter and raw filter.
 * The raw filter, which is the filter before any conditions are applied or inclusions resolved,
 * is kept for future use, particularly for patch application.
 * If needed, the filter is also patched with any available patches.
 */
interface DownloadWithRawInterface {
    (
        /**
         * The absolute URL from which the filter is to be downloaded.
         */
        url: string,
        /**
         * The options/configuration to be applied while downloading the filter.
         * This is required.
         */
        options: DownloadWithRawOptions,
    ): Promise<DownloadResult>;
}

/**
 * An interface representing defined expressions for condition resolution.
 *
 * @interface DefinedExpressions
 */
interface DefinedExpressions {
    adguard?: boolean,
    adguard_ext_chromium?: boolean,
    adguard_ext_chromium_mv3?: boolean,
    adguard_ext_firefox?: boolean,
    adguard_ext_edge?: boolean,
    adguard_ext_safari?: boolean,
    adguard_ext_opera?: boolean,
    adguard_ext_android_cb?: boolean
}

export interface DownloadResult {
    /**
     * Might be the same as raw filter if no conditions or includes were resolved.
     */
    filter: string[];

    /**
     * The raw filter, which is the filter before any conditions are applied or inclusions resolved.
     */
    rawFilter: string;

    /**
     * Flag to indicate if the patch update failed.
     *
     * @see {@link https://github.com/AdguardTeam/AdguardBrowserExtension/issues/2717}
     */
    isPatchUpdateFailed?: boolean;

    /**
     * HTTP response headers from the filter download.
     * Contains the Last-Modified header if present in the response.
     */
    headers?: FileDownloadHeaders;
}

/**
 * An interface representing a Filters Downloader, which provides methods to compile, download,
 * resolve conditions, resolve includes, and get the filter URL origin.
 *
 * @interface IFiltersDownloader
 */
interface IFiltersDownloader {
    compile: (rules: string[], filterOrigin?: string, expressions?: DefinedExpressions) => Promise<string[]>;
    download: DownloadInterface;
    downloadWithRaw: DownloadWithRawInterface;
    resolveConditions: (rules: string[], expressions?: DefinedExpressions) => string[];
    resolveIncludes: (rules: string[], filterOrigin?: string, expressions?: DefinedExpressions) => Promise<string[]>;
    getFilterUrlOrigin: (url: string) => string;
}

const FiltersDownloaderCreator = (FileDownloadWrapper: IFileDownloader): IFiltersDownloader => {
    const CONDITION_IF_DIRECTIVE_START = '!#if';
    const CONDITION_ELSE_DIRECTIVE_START = '!#else';
    const CONDITION_DIRECTIVE_END = '!#endif';

    const CONDITION_OPERATOR_NOT = '!';
    const CONDITION_OPERATOR_AND = '&&';
    const CONDITION_OPERATOR_OR = '||';
    const CONDITION_BRACKET_OPEN_CHAR = '(';
    const CONDITION_BRACKET_CLOSE_CHAR = ')';

    const INCLUDE_DIRECTIVE = '!#include';

    const REGEXP_EXTERNAL_ABSOLUTE_URL = /^((?!file)[a-z]+:\/\/|\/\/)/i;

    /**
     * Checks if the opening and closing brackets in a string are balanced.
     *
     * @param str The input string to check for bracket balance.
     * @returns Returns `true` if the brackets are balanced, `false` otherwise.
     */
    const checkBracketsBalance = (str: string): boolean => {
        let depth = 0;

        for (let i = 0; i < str.length; i += 1) {
            if (str[i] === CONDITION_BRACKET_OPEN_CHAR) {
                // if the char is an opening parenthesis, then we increase the depth
                depth += 1;
            } else if (str[i] === CONDITION_BRACKET_CLOSE_CHAR) {
                // if the char is a closing parenthesis, then we decrease the depth
                depth -= 1;
            }
            //  if the depth is negative we have a closing parenthesis
            //  before any matching opening parenthesis
            if (depth < 0) {
                return false;
            }
        }

        // If the depth is not null then a closing parenthesis is missing
        if (depth > 0) {
            return false;
        }

        return true;
    };

    /**
     * Parses url and returns its origin.
     *
     * @param url URL to parse.
     *
     * @returns URL origin if url can be parsed.
     * @throws If url cannot be parsed.
     */
    const getUrlOrigin = (url: string): string => {
        try {
            const { origin } = new URL(url);

            return origin;
        } catch (e) {
            throw new Error(`Invalid url: '${stripUrlCredentials(url)}'`);
        }
    };

    /**
     * Get the `filterOrigin` from url for relative path resolve.
     *
     * @param url Filter file URL.
     * @returns Valid origin url without a trailing slash.
     */
    const getFilterUrlOrigin = (url: string): string => {
        return url.substring(0, url.lastIndexOf('/'));
    };

    /**
     * Finds end of condition block started with startIndex.
     *
     * @param rules Array of all rules.
     * @param endDirective End directive for the condition block — `!#else` or `!#endif`.
     * @param startIndex Index of the start for presumed condition block.
     * @param endIndex Index of the end for presumed condition block,
     * needed for `!#else` directive if index of `!#endif` was found before to limit the search.
     *
     * @returns Index of the end of the condition block for the `endDirective`.
     */
    const findConditionBlockEnd = (
        rules: string[],
        endDirective: string,
        startIndex: number,
        endIndex: number,
    ): number => {
        const stack: string[] = [];

        for (let i = startIndex; i < endIndex; i += 1) {
            const rule = rules[i];

            if (rule.startsWith(CONDITION_IF_DIRECTIVE_START)) {
                stack.push(CONDITION_IF_DIRECTIVE_START);
            } else if (rule.startsWith(endDirective)) {
                if (stack.length > 0) {
                    stack.pop();
                } else {
                    return i;
                }
            }
        }

        return -1;
    };

    /**
     * Resolves a conditional expression to a boolean value based
     * on defined properties.
     *
     * @param expression The conditional expression to resolve.
     * @param definedExpressions An object containing defined properties for evaluation.
     *
     * @returns Returns `true` if the expression is `true` or its value in
     * `definedExpressions` is `true`; otherwise, returns `false`.
     */
    const resolveConditionConstant = (expression: string, definedExpressions?: DefinedExpressions): boolean => {
        if (expression === 'true') {
            return true;
        }

        const expressionAsKey = expression as keyof DefinedExpressions;
        if (definedExpressions?.[expressionAsKey] === true) {
            return true;
        }

        return false;
    };

    /**
     * Resolves a conditional expression and returns whether the expression
     * evaluates to `true` or `false` based on defined properties.
     *
     * @param rawExpression The raw conditional expression to resolve.
     * @param definedProperties An object containing defined expressions for
     * condition resolution.
     *
     * @returns Boolean `true` if the expression evaluates to `true`,
     * `false` otherwise.
     *
     * @throws Error If the expression is empty or contains incorrect brackets.
     */
    const resolveExpression = (rawExpression: string, definedProperties?: DefinedExpressions): boolean => {
        const expression = rawExpression.trim();

        if (!expression) {
            throw new Error('Invalid directives: Empty condition');
        }

        if (!checkBracketsBalance(expression)) {
            throw new Error('Invalid directives: Incorrect brackets');
        }

        // Replace bracketed expressions
        const openBracketIndex = expression.lastIndexOf(CONDITION_BRACKET_OPEN_CHAR);
        if (openBracketIndex !== -1) {
            const endBracketIndex = expression.indexOf(CONDITION_BRACKET_CLOSE_CHAR, openBracketIndex);
            const innerExpression = expression.substring(openBracketIndex + 1, endBracketIndex);
            const innerResult = resolveExpression(innerExpression, definedProperties);
            const resolvedInner = expression.substring(0, openBracketIndex)
                + innerResult + expression.substring(endBracketIndex + 1);

            return resolveExpression(resolvedInner, definedProperties);
        }

        let result;

        // Resolve logical operators
        const indexOfAndOperator = expression.indexOf(CONDITION_OPERATOR_AND);
        const indexOfOrOperator = expression.indexOf(CONDITION_OPERATOR_OR);
        const indexOfNotOperator = expression.indexOf(CONDITION_OPERATOR_NOT);

        if (indexOfOrOperator !== -1) {
            // Resolve both operands before applying `||` so that an empty
            // operand always throws, regardless of the left operand.
            const leftOperandResult = resolveExpression(
                expression.substring(0, indexOfOrOperator),
                definedProperties,
            );
            const rightOperandResult = resolveExpression(
                expression.substring(indexOfOrOperator + CONDITION_OPERATOR_OR.length, expression.length),
                definedProperties,
            );

            result = leftOperandResult || rightOperandResult;
        } else if (indexOfAndOperator !== -1) {
            // Resolve both operands before applying `&&` so that an empty
            // operand always throws, regardless of the left operand.
            const leftOperandResult = resolveExpression(
                expression.substring(0, indexOfAndOperator),
                definedProperties,
            );
            const rightOperandResult = resolveExpression(
                expression.substring(indexOfAndOperator + CONDITION_OPERATOR_AND.length, expression.length),
                definedProperties,
            );

            result = leftOperandResult && rightOperandResult;
        } else if (indexOfNotOperator === 0) {
            result = !resolveExpression(expression.substring(CONDITION_OPERATOR_NOT.length), definedProperties);
        } else {
            result = resolveConditionConstant(expression, definedProperties);
        }

        return result;
    };

    /**
     * Resolves a conditional directive and returns whether the condition is true based on defined properties.
     *
     * @param directive The conditional directive to resolve.
     * @param definedProperties An object containing defined expressions for condition resolution.
     * @returns `true` if the condition is true, `false` otherwise.
     */
    const resolveCondition = (directive: string, definedProperties?: DefinedExpressions): boolean => {
        const expression = directive.substring(CONDITION_IF_DIRECTIVE_START.length).trim();

        return resolveExpression(expression, definedProperties);
    };

    /**
     * Resolves conditional directives in a list of filtering rules based on
     * defined properties.
     *
     * @param rules The list of filtering rules to resolve.
     * @param definedExpressions An object containing defined expressions for
     * condition resolution.
     * @param urlOrigin The origin of the URL from which the filter was downloaded.
     *
     * @returns The resolved filtering rules after processing conditional directives.
     *
     * @throws Throws an error if invalid conditional directives are encountered.
     */
    const resolveConditions = (
        rules: string[],
        definedExpressions?: DefinedExpressions,
        urlOrigin?: string,
    ): string[] => {
        if (!definedExpressions) {
            return rules;
        }

        let result: string[] = [];

        for (let i = 0; i < rules.length; i += 1) {
            const rule = rules[i];

            if (rule.indexOf(CONDITION_IF_DIRECTIVE_START) === 0) {
                const endLineIndex = findConditionBlockEnd(
                    rules,
                    CONDITION_DIRECTIVE_END,
                    i + 1,
                    rules.length,
                );
                if (endLineIndex === -1) {
                    throwError(
                        'Invalid directives: Condition end not found',
                        rule,
                        getContext(rules, i),
                        urlOrigin,
                    );
                }

                const elseLineIndex = findConditionBlockEnd(
                    rules,
                    CONDITION_ELSE_DIRECTIVE_START,
                    i + 1,
                    endLineIndex,
                );
                let isConditionMatched = false;
                try {
                    isConditionMatched = resolveCondition(rule, definedExpressions);
                } catch (error: unknown) {
                    throwError(
                        error instanceof Error ? error.message : String(error),
                        rule,
                        getContext(rules, i),
                        urlOrigin,
                    );
                }

                // if there is no 'else' branch for the condition
                if (elseLineIndex === -1) {
                    if (isConditionMatched) {
                        const rulesUnderCondition = rules.slice(i + 1, endLineIndex);
                        // Resolve inner conditions in recursion
                        result = result
                            .concat(resolveConditions(rulesUnderCondition, definedExpressions, urlOrigin));
                    }
                } else {
                    // check if there is something after !#else
                    if (rules[elseLineIndex].trim().length !== CONDITION_ELSE_DIRECTIVE_START.length) {
                        throwError(
                            'Found invalid directive !#else',
                            rule,
                            getContext(rules, i),
                            urlOrigin,
                        );
                    }

                    if (isConditionMatched) {
                        const rulesForConditionTrue = rules.slice(i + 1, elseLineIndex);
                        // Resolve inner conditions in recursion
                        result = result
                            .concat(resolveConditions(rulesForConditionTrue, definedExpressions, urlOrigin));
                    } else {
                        const rulesForConditionFalse = rules.slice(elseLineIndex + 1, endLineIndex);
                        // Resolve inner conditions in recursion
                        result = result.concat(resolveConditions(
                            rulesForConditionFalse,
                            definedExpressions,
                            urlOrigin,
                        ));
                    }
                }

                // Skip to the end of block
                i = endLineIndex;
            } else if (rule.indexOf(CONDITION_ELSE_DIRECTIVE_START) === 0) {
                // Found !#else without !#if
                throwError(
                    'Found unexpected condition else branch:',
                    rule,
                    getContext(rules, i),
                    urlOrigin,
                );
            } else if (rule.indexOf(CONDITION_DIRECTIVE_END) === 0) {
                // Found !#endif without !#if
                throwError(
                    'Found unexpected condition end:',
                    rule,
                    getContext(rules, i),
                    urlOrigin,
                );
            } else {
                result.push(rule);
            }
        }

        return result;
    };

    /**
     * Validates a URL to ensure it matches the expected origin.
     *
     * @param url The URL to validate.
     * @param filterUrlOrigin The expected origin URL. If provided, the function
     * checks if the URL matches this origin.
     * @throws Throws an error if the URL is absolute and its origin doesn't
     * match the expected origin.
     */
    const validateUrl = (url: string, filterUrlOrigin?: string): void => {
        if (filterUrlOrigin) {
            if (ABSOLUTE_URL_REGEXP.test(url)) {
                // Include url is absolute
                const urlOrigin = getUrlOrigin(url);
                const filterOrigin = getUrlOrigin(filterUrlOrigin);
                if (urlOrigin !== filterOrigin) {
                    throw new Error(`Include url is rejected with origin: ${urlOrigin}`);
                }
            }
        }
    };

    /**
     * Validates and resolves include directive.
     *
     * @param line Line with directive.
     * @param filterOrigin Filter file URL origin or undefined.
     * @param definedExpressions An object with the defined properties.
     * @param context Previous lines for better error messages.
     * These properties might be used in pre-processor directives (`#if`, etc.).
     *
     * @returns A promise that returns string with rules if resolved and Error if rejected.
     * @throws Error if failed to resolve the include directive.
     */
    const resolveInclude = async (
        line: string,
        filterOrigin?: string,
        definedExpressions?: DefinedExpressions,
        context?: string,
    ): Promise<string | string[]> => {
        if (line.indexOf(INCLUDE_DIRECTIVE) !== 0) {
            return Promise.resolve(line);
        }
        const includeTarget = line.substring(INCLUDE_DIRECTIVE.length).trim();
        let url = includeTarget;

        if (FILE_URL_TARGET_REGEXP.test(url)) {
            // A `file:` URL is a local source, so a known origin follows the
            // same containment rule as a relative path. The target must not go
            // through validateUrl(): both `file:` origins are the string
            // "null", so the origin check would pass and the target would stay
            // absolute, and getLocalFile() would prepend the origin to it.
            if (filterOrigin && !FILE_URL_REGEXP.test(filterOrigin)) {
                // A `file:` target under another origin is outside the local
                // directory.
                return Promise.resolve([]);
            }

            if (filterOrigin) {
                const resolvedIncludePath = resolveIncludePath(url, filterOrigin);

                if (resolvedIncludePath === null) {
                    // uBO ignores an include that points outside the directory
                    // of the file that contains the directive, and so do we.
                    return Promise.resolve([]);
                }

                url = resolvedIncludePath;
            }

            // When the origin is unknown, the absolute URL is left to the
            // platform loader, as the relative branch does. The loader does not
            // prepend an origin to an absolute URL, so no doubled path appears.
        } else if (ABSOLUTE_URL_REGEXP.test(url)) {
            // Absolute URLs keep the existing validation and download flow.
            validateUrl(url, filterOrigin);
        } else if (typeof filterOrigin === 'string' && url !== '') {
            const resolvedIncludePath = resolveIncludePath(url, filterOrigin);

            if (resolvedIncludePath === null) {
                // uBO ignores an include that points outside the directory of
                // the file that contains the directive, and so do we.
                return Promise.resolve([]);
            }

            url = resolvedIncludePath;
        }

        let filter: string[] = [];
        try {
            // eslint-disable-next-line @typescript-eslint/no-use-before-define
            const downloadResult = await downloadFilterRules(url, {
                filterOrigin,
                definedExpressions,
                resolveDirectives: true,
            });
            filter = downloadResult.filter;
        } catch (error: unknown) {
            // The resolver appends a scheme-less target to a URL origin, so the
            // userinfo can appear in the path of the resolved URL. The wrapper
            // does not know that the path segment is a userinfo, so the known
            // value is passed to the error builder.
            throwError(
                'Failed to resolve the include directive',
                line,
                context,
                filterOrigin,
                error,
                [
                    [url, stripKnownUrlCredentials(url)],
                    [includeTarget, stripKnownUrlCredentials(includeTarget)],
                ],
            );
        }

        const MAX_LINES_TO_SCAN = 50;
        // Math.min inside for loop, because filter.length changes
        for (let i = 0; i < Math.min(MAX_LINES_TO_SCAN, filter.length); i += 1) {
            if (filter[i].trim().startsWith('! Diff-Path:')) {
                filter.splice(i, 1);
            }
        }

        return filter;
    };

    /**
     * Resolves include directives.
     *
     * When `filterOrigin` is not a string, the function does not know the
     * directory of the containing file. It skips the containment check and
     * leaves a relative include or an absolute `file:` include to the platform
     * file loader, which resolves it: the Node.js build from the current
     * working directory, the browser build against the page URL.
     *
     * @param rules Array of rules.
     * @param filterOrigin Filter file URL origin, or `undefined` when the
     * directory is unknown. A `null` value is treated the same way.
     * @param definedExpressions An object with the defined expressions for conditions resolution.
     * These properties might be used in pre-processor directives (`#if`, etc.).
     *
     * @returns A promise with rules when if resolved and Error if rejected.
     */
    const resolveIncludes = async (
        rules: string[],
        filterOrigin?: string,
        definedExpressions?: DefinedExpressions,
    ): Promise<string[]> => {
        const promises = rules.map((rule, index) => {
            return resolveInclude(rule, filterOrigin, definedExpressions, getContext(rules, index));
        });

        let result: string[] = [];
        // We do not use here Promise.all because it freezes the Chromium browsers and electron built on it, if there
        // are more than 1_100_00 promises. Also, we consider that we can afford promises to be resolved sequentially.
        for (let i = 0; i < promises.length; i += 1) {
            // eslint-disable-next-line no-await-in-loop
            const resolved = await promises[i];
            if (Array.isArray(resolved)) {
                result = result.concat(resolved);
            } else {
                result.push(resolved);
            }
        }

        return result;
    };

    /**
     * Splits filter by lines.
     * @param filter Filter to split.
     * @returns Array of strings.
     */
    const splitFilter = (filter: string): string[] => {
        return filter.trim().split(/[\r\n]+/);
    };

    /**
     * Downloads filter rules from an external URL or a local path and resolves
     * pre-processor directives.
     *
     * @param url Filter file absolute URL or relative path.
     * @param downloadOptions Options to be applied while downloading the filter.
     *
     * @returns A promise that returns an array of strings with rules when
     * resolved or an Error if rejected.
     * @throws Error if validateChecksum flag is true and checksum is invalid.
     */
    const externalDownload = async (
        url: string,
        downloadOptions?: DownloadOptions,
    ): Promise<DownloadResult> => {
        const filterUrlOrigin = downloadOptions?.filterOrigin;

        const filterUrl = !ABSOLUTE_URL_REGEXP.test(url) && ABSOLUTE_URL_REGEXP.test(filterUrlOrigin || '')
            // getting absolute url for external file with relative url
            ? `${filterUrlOrigin}/${url}`
            : url;

        const downloadResult = await FileDownloadWrapper.getExternalFile(filterUrl);
        const { content: rawFilter, headers } = downloadResult;

        if (downloadOptions && downloadOptions.validateChecksum) {
            if (!isValidChecksum(rawFilter, downloadOptions.validateChecksumStrict)) {
                throw new Error('Invalid checksum');
            }
        }

        const filter = splitFilter(rawFilter);

        if (!downloadOptions?.resolveDirectives) {
            return {
                filter,
                rawFilter,
                headers,
            };
        }

        const urlOrigin = getFilterUrlOrigin(filterUrl);
        const conditionsResult = resolveConditions(filter, downloadOptions.definedExpressions, urlOrigin);
        const includesResult = await resolveIncludes(
            conditionsResult,
            urlOrigin,
            downloadOptions.definedExpressions,
        );

        return {
            filter: includesResult,
            rawFilter,
            headers,
        };
    };

    /**
     * Compiles filter content.
     *
     * When `filterOrigin` is not a string, relative includes are left to the
     * platform file loader: the Node.js build resolves them from the current
     * working directory, the browser build against the page URL. The
     * containment check is not applied in that case.
     *
     * @param rules Array of strings.
     * @param filterOrigin Filter file URL origin, or `undefined` when the
     * directory is unknown. A `null` value is treated the same way.
     * @param definedProperties An object with the defined properties.
     * These properties might be used in pre-processor directives (`#if`, etc.).
     * @returns A promise that returns {string} with rules when if resolved and {Error} if rejected.
     */
    const compile = (
        rules: string[],
        filterOrigin?: string,
        definedProperties?: DefinedExpressions,
    ): Promise<string[]> => {
        // Resolve 'if' conditions
        const resolvedConditionsResult = resolveConditions(rules, definedProperties, filterOrigin);

        // Resolve 'includes' directives
        return resolveIncludes(resolvedConditionsResult, filterOrigin, definedProperties);
    };

    /**
     * Gets filter rules from a local path and resolves pre-processor directives.
     *
     * @param url Path to the local file.
     * @param downloadOptions Options to be applied while downloading the filter.
     * @returns A promise that returns an array of strings with rules when resolved or an Error if rejected.
     * @throws Error if validateChecksum flag is true and checksum is invalid.
     * @throws Error if `url` is an absolute `file:` URL and `filterOrigin` is
     * set, because the include flow must resolve it to a relative path first.
     */
    const getLocalFile = async (
        url: string,
        downloadOptions: DownloadOptions,
    ): Promise<DownloadResult> => {
        const { filterOrigin } = downloadOptions;

        if (filterOrigin && FILE_URL_TARGET_REGEXP.test(url)) {
            // An absolute `file:` URL target is complete. `resolveInclude()`
            // must pass a path relative to the origin, so an absolute URL here
            // would bypass the containment check.
            throw new Error(`An absolute file URL cannot be resolved against the filter origin: '${url}'`);
        }

        const urlToLoad = filterOrigin
            ? `${filterOrigin}/${url}`
            : url;

        const downloadResult = await FileDownloadWrapper.getLocalFile(urlToLoad);
        const { content: rawFilter, headers } = downloadResult;

        if (downloadOptions && downloadOptions.validateChecksum) {
            if (!isValidChecksum(rawFilter, downloadOptions.validateChecksumStrict)) {
                throw new Error('Invalid checksum');
            }
        }

        const filterContent = splitFilter(rawFilter);

        if (!downloadOptions?.resolveDirectives) {
            return {
                filter: filterContent,
                rawFilter,
                headers,
            };
        }

        const urlOrigin = getFilterUrlOrigin(urlToLoad);
        // Resolve 'if' conditions and 'includes' directives
        const conditionsResult = resolveConditions(filterContent, downloadOptions.definedExpressions, urlOrigin);
        const includesResult = await resolveIncludes(conditionsResult, urlOrigin, downloadOptions.definedExpressions);
        return {
            filter: includesResult,
            rawFilter,
            headers,
        };
    };

    /**
     * Downloads filter rules from a URL and resolves pre-processor directives.
     *
     * @param url Filter file URL.
     * @param downloadOptions Options to be applied while downloading the filter.
     * These properties might be used in pre-processor directives (`#if`, etc.).
     *
     * @returns A promise that returns an array of strings with rules when
     * resolved or an Error if rejected.
     */
    const downloadFilterRules = (
        url: string,
        downloadOptions: DownloadOptions,
    ): Promise<DownloadResult> => {
        if (
            REGEXP_EXTERNAL_ABSOLUTE_URL.test(url)
            || REGEXP_EXTERNAL_ABSOLUTE_URL.test(downloadOptions.filterOrigin || '')
        ) {
            return externalDownload(url, downloadOptions);
        }
        return getLocalFile(url, downloadOptions);
    };

    /**
     * Downloads a specified filter and resolves all the pre-processor directives from there.
     *
     * @param url The URL of the filter to download.
     * @param definedExpressions An object with the defined properties.
     * These properties might be used in pre-processor directives (`#if`, etc.).
     * @param options Options to be applied while downloading the filter.
     *
     * @returns A promise that resolves with a list of rules and rejects with an error if unable to download.
     * @throws Error if validateChecksum flag is true and checksum is invalid.
     */
    const download = async (
        url: string,
        definedExpressions?: DefinedExpressions,
        options?: LegacyDownloadOptions,
    ): Promise<string[]> => {
        let filterUrlOrigin;
        if (url && REGEXP_EXTERNAL_ABSOLUTE_URL.test(url)) {
            filterUrlOrigin = getFilterUrlOrigin(url);
        }

        const result = await downloadFilterRules(url, {
            filterOrigin: filterUrlOrigin,
            definedExpressions,
            resolveDirectives: true,
            validateChecksum: options?.validateChecksum,
            validateChecksumStrict: options?.validateChecksumStrict,
        });

        // if 'allowEmptyResponse' option is not set, an empty filter will not be loaded.
        // only included filters can be empty, in this case.
        // if 'allowEmptyResponse' option is set, the empty file will be downloaded.
        if (
            result.filter
            && result.filter.join().trim() === ''
            && !options?.allowEmptyResponse
        ) {
            throw new Error('Response is empty');
        }

        return result.filter;
    };

    /**
     * Resolves conditions and includes based on the provided raw filter, options, and filter URL origin.
     *
     * @param rawFilter The raw filter to be resolved.
     * @param options The options used in the resolution process.
     * @param filterUrlOrigin The origin of the filter URL.
     *
     * @returns A Promise that resolves to the result of resolving the includes.
     */
    async function resolveConditionsAndIncludes(
        rawFilter: string,
        options: DownloadWithRawOptions,
        filterUrlOrigin?: string,
    ): Promise<string[]> {
        const filter = splitFilter(rawFilter);
        const resolvedConditionsResult = resolveConditions(filter, options.definedExpressions, filterUrlOrigin);
        return resolveIncludes(
            resolvedConditionsResult,
            filterUrlOrigin,
            options.definedExpressions,
        );
    }

    /**
     * Downloads filter rules from a URL and resolves pre-processor directives.
     *
     * @param url Filter file URL.
     * @param options Options to be applied while downloading the filter.
     *
     * @returns A promise that returns an array of strings with rules.
     */
    async function downloadAndProcess(url: string, options: DownloadWithRawOptions): Promise<DownloadResult> {
        let filterUrlOrigin;
        if (url && REGEXP_EXTERNAL_ABSOLUTE_URL.test(url)) {
            filterUrlOrigin = getFilterUrlOrigin(url);
        }

        const result = await downloadFilterRules(url, {
            filterOrigin: filterUrlOrigin,
            definedExpressions: options.definedExpressions,
            // `false` for not resolving directives
            resolveDirectives: false,
            validateChecksum: options.validateChecksum,
            validateChecksumStrict: options.validateChecksumStrict,
        });

        // if 'allowEmptyResponse' option is not set, an empty filter will not be loaded.
        // only included filters can be empty, in this case.
        // if 'allowEmptyResponse' option is set, the empty file will be downloaded.
        if (
            result.filter
            && result.filter.join().trim() === ''
            && !options?.allowEmptyResponse
        ) {
            throw new Error('Response is empty');
        }

        const includesResult = await resolveConditionsAndIncludes(result.rawFilter, options, filterUrlOrigin);

        return {
            filter: includesResult,
            rawFilter: result.rawFilter,
            headers: result.headers,
        };
    }

    /**
     * Downloads filter rules from a URL without resolving pre-processor directives.
     *
     * @param url Filter file URL.
     * @param options Options to be applied while downloading the filter.
     *
     * @returns A promise that returns an array of strings with rules when
     * resolved or an Error if rejected.
     *
     * @throws An error if
     * - validateChecksum flag is true and checksum is invalid;
     * - DiffUpdater.applyPatch() fails and the thrown error is not {@link UnacceptableResponseError}.
     */
    const downloadWithRaw: DownloadWithRawInterface = async (url, options) => {
        options.verbose ??= false;
        options.force ??= false;

        let filterUrlOrigin;
        if (url && REGEXP_EXTERNAL_ABSOLUTE_URL.test(url)) {
            filterUrlOrigin = getFilterUrlOrigin(url);
        }

        // Patch updates are not supported for URLs with credentials: the diff
        // builder requests patch URLs with native `fetch`, which rejects URLs
        // that contain userinfo. Download the full filter instead.
        const hasCredentials = parseUrlCredentials(url).credentials !== undefined;

        // if options.force, then download the whole filter
        // if !options.rawFilter, then return result as is, since it is not possible to apply
        // patches without the raw filter
        if (options.force || !options.rawFilter || hasCredentials) {
            return downloadAndProcess(url, options);
        }

        let rawFilter: string | null = '';

        try {
            rawFilter = await DiffUpdater.applyPatch({
                filterUrl: url,
                filterContent: options.rawFilter,
                verbose: options.verbose,
            });
        } catch (e) {
            if (e instanceof UnacceptableResponseError) {
                return {
                    filter: splitFilter(options.rawFilter),
                    rawFilter: options.rawFilter,
                    isPatchUpdateFailed: true,
                    headers: undefined,
                };
            }

            // if the error is not UnacceptableResponseError, then rethrow it further
            throw e;
        }

        // applyPatch returns null if there is no Diff-Path in the filter metadata
        if (rawFilter === null) {
            const downloadResult = await downloadAndProcess(url, options);
            return downloadResult;
        }

        // Fetch headers separately for patch-related flows, since DiffUpdater
        // does not expose HTTP response headers from its internal requests.
        // Note: this is a best-effort extra HEAD request — the returned
        // Last-Modified value may not exactly match the response that the
        // patch was fetched from (e.g. if the server updated between requests).
        const headers = FileDownloadWrapper.getExternalFileHeaders
            ? await FileDownloadWrapper.getExternalFileHeaders(url)
            : undefined;

        // if nothing changed, then return result as is
        if (rawFilter === options.rawFilter) {
            return {
                filter: splitFilter(options.rawFilter),
                rawFilter: options.rawFilter,
                headers,
            };
        }

        const resolveResult = await resolveConditionsAndIncludes(
            rawFilter,
            options,
            filterUrlOrigin,
        );

        return {
            filter: resolveResult,
            rawFilter,
            headers,
        };
    };

    return {
        compile,
        download,
        downloadWithRaw,
        resolveConditions,
        resolveIncludes,
        getFilterUrlOrigin,
    };
};

export {
    IFiltersDownloader,
    DefinedExpressions,
    FiltersDownloaderCreator,
};
