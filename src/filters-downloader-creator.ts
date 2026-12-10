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
import { createLogger } from './helpers/create-logger';
import { throwError, getContext } from './helpers/logger';
import {
    ABSOLUTE_URL_REGEXP,
    parseUrlCredentials,
    serializeUrlWithExplicitPort,
    startsWithUserinfo,
    stripKnownUrlCredentials,
    stripUrlCredentials,
} from './common/url';
import {
    resolveIncludePath,
    FILE_URL_REGEXP,
    FILE_URL_TARGET_REGEXP,
    isWindowsPath,
    usesBackslashSeparators,
} from './common/include-path';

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
    allowEmptyResponse?: boolean,
    /**
     * URLs on the current include path. The root filter URL is the first value.
     * The set detects a cyclic include before the repeated download starts.
     */
    includePath?: Set<string>
}

/**
 * Logger that a consumer passes to control where the library writes its
 * messages. Every method is optional, so a consumer can pass a partial logger.
 * A missing method drops the message. When no logger is passed, the library
 * writes nothing.
 */
interface FiltersDownloaderLogger {
    /**
     * Logs an error message.
     */
    error?: (message: string) => void;

    /**
     * Logs a warning message.
     */
    warn?: (message: string) => void;

    /**
     * Logs an informational message.
     */
    info?: (message: string) => void;

    /**
     * Logs a debug message.
     */
    debug?: (message: string) => void;
}

/**
 * These options were added separately to the download method to support backward compatibility.
 */
interface LegacyDownloadOptions {
    validateChecksum?: boolean,
    validateChecksumStrict?: boolean
    allowEmptyResponse?: boolean,

    /**
     * Logger that receives the messages of the library. By default, the
     * library writes nothing.
     */
    logger?: FiltersDownloaderLogger,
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
     * Logger that receives the messages of the library. Every method is
     * optional, so a partial logger is valid. By default, the library writes
     * nothing.
     */
    logger?: FiltersDownloaderLogger,

    /**
     * Deprecated no-op kept for backward compatibility. The library writes
     * nothing to the console.
     *
     * @deprecated Use the `logger` option instead — the library no longer writes to the console.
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
 * Result of a search for the end of a condition block.
 */
interface ConditionBlockEndSearchResult {
    /**
     * Index of the directive that ends the block for the searched end
     * directive, or `-1` when the block has no end.
     */
    endIndex: number;

    /**
     * Index of a second `!#else` inside the same conditional block, or `-1`
     * when there is no such directive. Such an input is invalid.
     */
    duplicateElseIndex: number;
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

/**
 * Checks whether a scheme-less include target starts with a userinfo
 * component, for example `user:pass@example.org`.
 *
 * An absolute URL is a valid target and keeps its userinfo. Both `/` and `\`
 * separate path segments here. Only the first non-empty path segment is
 * checked, so a colon in a later segment, for example
 * `sub/file:name@2x.txt`, stays a path. Inside that segment a colon must come
 * before the last at sign, because a username can contain an at sign, as in
 * `email@example.com:secret@example.org`. A colon that follows the first `?`
 * or `#` does not start userinfo, so `file@2x.txt?u=a:b@c` stays a path. A
 * password can contain `?` or `#`, so a colon before the last at sign is still
 * userinfo, for example
 * `email@example.com:2024#Secret1@example.org/filter.txt`. A drive-absolute
 * path such as `C:\filters\include.txt` stays a path, because its first
 * segment is the drive prefix and has no at sign. The check uses the same
 * function as the credential redaction, so the rejection and the redaction
 * cannot drift apart.
 *
 * @param target Include target.
 *
 * @returns `true` if the target starts with a scheme-less userinfo component.
 */
const isSchemalessUserinfoTarget = (target: string): boolean => {
    if (ABSOLUTE_URL_REGEXP.test(target)) {
        return false;
    }

    const path = target.replace(/\\/g, '/');
    const firstSegment = path.split('/').find((segment) => segment !== '');

    if (firstSegment === undefined) {
        return false;
    }

    return startsWithUserinfo(firstSegment);
};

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

    const REGEXP_EXTERNAL_ABSOLUTE_URL = /^((?!file:)[a-z]+:\/\/|\/\/)/i;

    /**
     * Scheme used to parse a protocol-relative URL, which `new URL()` cannot
     * parse without a base URL.
     */
    const URL_SCHEME_PLACEHOLDER = 'http:';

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
     * For a URL source the origin is the directory URL from the URL parser, so
     * it keeps the authority and drops the query and the fragment. A URL
     * without a path therefore keeps its host instead of losing the authority
     * to the slash in `://`.
     *
     * A Windows path and a `file:` URL are split at the last path separator. A
     * backslash in a POSIX name is data, not a separator, and a backslash in a
     * URL query or fragment cannot change the origin because they are cut
     * first.
     *
     * A source is a URL only when it has a scheme with two slashes or starts
     * with `//`, the same rule the downloader uses. A value such as
     * `http:example.org/filter.txt` is a local file name, so its origin is
     * derived with the separator split.
     *
     * @param url Filter file URL or local path.
     * @returns Valid origin url without a trailing slash.
     */
    const getFilterUrlOrigin = (url: string): string => {
        const isFileUrl = FILE_URL_REGEXP.test(url);
        const isWindowsLocalPath = !isFileUrl && isWindowsPath(url);
        const isUrlSource = !isFileUrl
            && !isWindowsLocalPath
            && REGEXP_EXTERNAL_ABSOLUTE_URL.test(url);

        if (isUrlSource) {
            const isProtocolRelative = url.startsWith('//');
            const urlToParse = isProtocolRelative ? `${URL_SCHEME_PLACEHOLDER}${url}` : url;

            try {
                const parsedDirectoryUrl = new URL('.', urlToParse);
                const directoryUrl = isProtocolRelative
                    ? serializeUrlWithExplicitPort(parsedDirectoryUrl, url)
                    : parsedDirectoryUrl.href;
                const directory = directoryUrl.replace(/\/$/, '');

                return isProtocolRelative
                    ? directory.slice(URL_SCHEME_PLACEHOLDER.length)
                    : directory;
            } catch {
                // An opaque URL has no directory. The separator split below
                // keeps the previous behavior for it.
            }
        }

        // A `file:` URL and a URL the parser rejected can carry a query or a
        // fragment. A local path keeps `?` and `#` as file name characters.
        const separatorSource = isUrlSource || isFileUrl
            ? url.replace(/[?#].*$/, '')
            : url;
        const lastSlash = separatorSource.lastIndexOf('/');
        const lastBackslash = isWindowsPath(separatorSource)
            || FILE_URL_TARGET_REGEXP.test(separatorSource)
            ? separatorSource.lastIndexOf('\\')
            : -1;

        return url.substring(0, Math.max(lastSlash, lastBackslash));
    };

    /**
     * Returns the separator used to join an include path to a local origin.
     *
     * A path that uses only backslashes keeps them, so a nested include URL
     * does not mix separators and its own origin stays correct. A URL origin
     * and a path with a forward slash use a forward slash.
     *
     * @param filterOrigin Origin used to download the filter.
     *
     * @returns Path separator for the origin.
     */
    const getOriginPathSeparator = (filterOrigin: string): string => (
        usesBackslashSeparators(filterOrigin) ? '\\' : '/'
    );

    /**
     * Returns the canonical form of a filter source URL.
     *
     * Include keys are normalized by the URL parser, so every URL that the
     * include path holds must use the same form. Otherwise a non-canonical
     * source URL, for example one with an explicit default port or an uppercase
     * host, starts one repeated download before the cycle is detected. A local
     * path is returned as is.
     *
     * @param url Filter URL or local path.
     *
     * @returns Canonical URL of the filter source.
     */
    const getCanonicalFilterUrl = (url: string): string => {
        if (!REGEXP_EXTERNAL_ABSOLUTE_URL.test(url)) {
            return url;
        }

        const isProtocolRelative = url.startsWith('//');
        const urlToParse = isProtocolRelative ? `${URL_SCHEME_PLACEHOLDER}${url}` : url;

        try {
            const parsedUrl = new URL(urlToParse);
            const canonicalUrl = isProtocolRelative
                ? serializeUrlWithExplicitPort(parsedUrl, url)
                : parsedUrl.href;

            return isProtocolRelative
                ? canonicalUrl.slice(URL_SCHEME_PLACEHOLDER.length)
                : canonicalUrl;
        } catch {
            return url;
        }
    };

    /**
     * Returns the URL that the download path reads for a filter source.
     *
     * An absolute URL is canonicalized. A relative path is joined to the origin
     * with the same separator that the local loader uses, and a URL origin gets
     * the forward slash that the external loader uses. The result is the
     * canonical key of the include path, so a relative target, a root-absolute
     * target, and an absolute target of the same file produce the same key.
     *
     * @param url Filter file URL or include path.
     * @param filterOrigin Directory of the file that contains the directive.
     *
     * @returns Canonical URL of the filter source.
     */
    const getFilterSourceUrl = (url: string, filterOrigin?: string): string => {
        if (typeof filterOrigin !== 'string' || filterOrigin === '') {
            return url;
        }

        if (ABSOLUTE_URL_REGEXP.test(url)) {
            return getCanonicalFilterUrl(url);
        }

        if (ABSOLUTE_URL_REGEXP.test(filterOrigin)) {
            const separator = filterOrigin.endsWith('/') ? '' : '/';

            return getCanonicalFilterUrl(`${filterOrigin}${separator}${url.replace(/^[\\/]+/, '')}`);
        }

        return `${filterOrigin}${getOriginPathSeparator(filterOrigin)}${url}`;
    };

    /**
     * Creates the include path for a root filter.
     *
     * @param url Root filter URL or local path.
     *
     * @returns Include path with the canonical root URL.
     */
    const createIncludePath = (url: string): Set<string> => new Set<string>([getCanonicalFilterUrl(url)]);

    /**
     * Returns the origin to resolve includes against.
     *
     * The origin is derived from the source in the same way as
     * `getLocalFile()` derives it, so `downloadWithRaw()` applies the same
     * include rule as `download()`. A `file:` source is loaded by
     * `getLocalFile()` without a `filterOrigin`, because the source itself is
     * the target. Its includes still need the directory of the source file to
     * apply the containment rule, so the origin is derived here for the include
     * step only. A plain local path and an extension URL get the same
     * treatment.
     *
     * @param url Filter file URL.
     * @param filterOrigin Origin used to download the filter, if known.
     *
     * @returns Origin to resolve includes against, or `undefined` when the
     * source URL is empty.
     */
    const getIncludeFilterOrigin = (url: string, filterOrigin?: string): string | undefined => {
        if (typeof filterOrigin === 'string') {
            return filterOrigin;
        }

        if (!url) {
            return undefined;
        }

        return getFilterUrlOrigin(url);
    };

    /**
     * Finds end of condition block started with startIndex.
     *
     * When `endDirective` is `!#else`, the search also reports a second
     * `!#else` in the same conditional block, at any nesting level.
     *
     * @param rules Array of all rules.
     * @param endDirective End directive for the condition block — `!#else` or `!#endif`.
     * @param startIndex Index of the start for presumed condition block.
     * @param endIndex Index of the end for presumed condition block,
     * needed for `!#else` directive if index of `!#endif` was found before to limit the search.
     *
     * @returns The index of the end directive and, when `endDirective` is
     * `!#else`, the index of a second `!#else` inside the same conditional
     * block. Each index is `-1` when the matching directive was not found.
     */
    const findConditionBlockEnd = (
        rules: string[],
        endDirective: string,
        startIndex: number,
        endIndex: number,
    ): ConditionBlockEndSearchResult => {
        const isElseSearch = endDirective === CONDITION_ELSE_DIRECTIVE_START;
        // Tracks the open nested blocks. A value is `true` after the block
        // has seen its `!#else`.
        const stack: boolean[] = [];
        let elseIndex = -1;
        let duplicateElseIndex = -1;

        for (let i = startIndex; i < endIndex; i += 1) {
            const rule = rules[i];

            if (rule.startsWith(CONDITION_IF_DIRECTIVE_START)) {
                stack.push(false);
                continue;
            }

            if (isElseSearch && rule.startsWith(CONDITION_DIRECTIVE_END)) {
                if (stack.length > 0) {
                    stack.pop();
                }
                continue;
            }

            if (!rule.startsWith(endDirective)) {
                continue;
            }

            if (!isElseSearch) {
                if (stack.length > 0) {
                    stack.pop();
                } else {
                    return { endIndex: i, duplicateElseIndex: -1 };
                }
                continue;
            }

            if (stack.length > 0) {
                const nestedBlockIndex = stack.length - 1;
                if (stack[nestedBlockIndex]) {
                    // A second `!#else` in the same nested block is invalid.
                    if (duplicateElseIndex === -1) {
                        duplicateElseIndex = i;
                    }
                } else {
                    stack[nestedBlockIndex] = true;
                }
                continue;
            }

            if (elseIndex === -1) {
                elseIndex = i;
            } else if (duplicateElseIndex === -1) {
                // A second `!#else` in the block itself is invalid too.
                duplicateElseIndex = i;
            }
        }

        return { endIndex: elseIndex, duplicateElseIndex };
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
                const endifSearch = findConditionBlockEnd(
                    rules,
                    CONDITION_DIRECTIVE_END,
                    i + 1,
                    rules.length,
                );
                const endLineIndex = endifSearch.endIndex;

                if (endLineIndex === -1) {
                    throwError(
                        'Invalid directives: Condition end not found',
                        rule,
                        getContext(rules, i),
                        urlOrigin,
                    );
                }

                const elseSearch = findConditionBlockEnd(
                    rules,
                    CONDITION_ELSE_DIRECTIVE_START,
                    i + 1,
                    endLineIndex,
                );

                if (elseSearch.duplicateElseIndex !== -1) {
                    throwError(
                        'Found duplicate condition else branch:',
                        rules[elseSearch.duplicateElseIndex],
                        getContext(rules, elseSearch.duplicateElseIndex),
                        urlOrigin,
                    );
                }

                const elseLineIndex = elseSearch.endIndex;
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
                            rules[elseLineIndex],
                            getContext(rules, elseLineIndex),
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
     * checks if the URL matches this origin. A local directory has no URL
     * origin, so an absolute URL target never matches it.
     * @throws Throws an error if the URL is absolute and its origin doesn't
     * match the expected origin.
     */
    const validateUrl = (url: string, filterUrlOrigin?: string): void => {
        if (filterUrlOrigin) {
            if (ABSOLUTE_URL_REGEXP.test(url)) {
                // Include url is absolute
                const urlOrigin = getUrlOrigin(url);
                // A local directory has no URL origin, so an absolute URL
                // target cannot match it.
                const filterOrigin = ABSOLUTE_URL_REGEXP.test(filterUrlOrigin)
                    ? getUrlOrigin(filterUrlOrigin)
                    : null;
                if (urlOrigin !== filterOrigin) {
                    throw new Error(`Include url is rejected with origin: ${urlOrigin}`);
                }
            }
        }
    };

    /**
     * Validates and resolves an include directive.
     *
     * @param line Line with the `!#include` directive.
     * @param filterOrigin Filter file URL origin or undefined.
     * @param definedExpressions An object with the defined properties.
     * @param context Previous lines for better error messages.
     * These properties might be used in pre-processor directives (`#if`, etc.).
     * @param includePath URLs on the current include path, used to detect a cycle.
     *
     * @returns A promise that resolves with the rules from the include.
     * @throws Error if failed to resolve the include directive.
     */
    const resolveInclude = async (
        line: string,
        filterOrigin?: string,
        definedExpressions?: DefinedExpressions,
        context?: string,
        includePath: Set<string> = new Set(),
    ): Promise<string[]> => {
        const includeTarget = line.substring(INCLUDE_DIRECTIVE.length).trim();
        let url = includeTarget;

        // A scheme-less target whose first path segment has the `userinfo@host`
        // shape can never be a valid same-origin include. Reject it before path
        // resolution, so the library does not read a file or make a request for
        // it. The error names the directive, and the logger redacts the
        // credentials from the directive and the context.
        if (isSchemalessUserinfoTarget(url)) {
            throwError(
                'Invalid !#include target: a scheme-less target cannot contain userinfo',
                line,
                context,
                filterOrigin,
            );
        }

        // A relative path and an absolute `file:` URL follow the same
        // containment rule. A `file:` target cannot go through `validateUrl()`:
        // both `file:` origins are the string "null", so the origin check always
        // passes. `resolveIncludePath()` converts such a target to a relative
        // path, and `getLocalFile()` rejects an absolute `file:` URL that still
        // has an origin. When the origin is unknown, a relative include or an
        // absolute `file:` include is left to the platform loader, which does
        // not prepend an origin to an absolute URL, so no doubled path appears.
        if (!FILE_URL_TARGET_REGEXP.test(url) && ABSOLUTE_URL_REGEXP.test(url)) {
            // Absolute non-`file:` URLs keep the existing validation and
            // download flow.
            validateUrl(url, filterOrigin);
        } else if (typeof filterOrigin === 'string' && url !== '') {
            const resolvedIncludePath = resolveIncludePath(url, filterOrigin);

            if (resolvedIncludePath === null) {
                // uBO ignores an include that points outside the directory of
                // the file that contains the directive, and so do we.
                return [];
            }

            url = resolvedIncludePath;
        }

        const filterSourceUrl = getFilterSourceUrl(url, filterOrigin);

        if (includePath.has(filterSourceUrl)) {
            throwError('Cyclic include detected', line, context, filterOrigin);
        }

        includePath.add(filterSourceUrl);

        let filter: string[] = [];
        try {
            // eslint-disable-next-line @typescript-eslint/no-use-before-define
            const downloadResult = await downloadFilterRules(url, {
                filterOrigin,
                definedExpressions,
                resolveDirectives: true,
                includePath,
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
        } finally {
            includePath.delete(filterSourceUrl);
        }

        const DIFF_PATH_HEADER = '! Diff-Path:';

        // A `! Diff-Path:` line can belong only to the leading header block.
        // Stop the scan at the first rule, so a large filter does not pay for a
        // scan of all its rules. The original array is returned when the block
        // has no such line, so an include without one is not copied.
        //
        // The block includes an optional first user-agent line, such as
        // `[Adblock Plus 2.0]`, which diff-builder keeps first, and blank lines.
        let headerEnd = 0;
        while (headerEnd < filter.length) {
            const trimmedLine = filter[headerEnd].trim();
            // A user-agent line is valid only as the first line of a list.
            const isUserAgentLine = headerEnd === 0 && trimmedLine.startsWith('[');
            const isCommentOrBlank = trimmedLine === '' || trimmedLine.startsWith('!');

            if (!isCommentOrBlank && !isUserAgentLine) {
                break;
            }

            headerEnd += 1;
        }

        let firstDiffPathIndex = -1;
        for (let i = 0; i < headerEnd; i += 1) {
            if (filter[i].trim().startsWith(DIFF_PATH_HEADER)) {
                firstDiffPathIndex = i;
                break;
            }
        }

        if (firstDiffPathIndex === -1) {
            return filter;
        }

        const filterWithoutDiffPath = filter.slice(0, firstDiffPathIndex);

        for (let i = firstDiffPathIndex + 1; i < filter.length; i += 1) {
            const filterLine = filter[i];
            const isDiffPath = i < headerEnd && filterLine.trim().startsWith(DIFF_PATH_HEADER);

            if (!isDiffPath) {
                filterWithoutDiffPath.push(filterLine);
            }
        }

        return filterWithoutDiffPath;
    };

    /**
     * Resolves include directives.
     *
     * When `filterOrigin` is not a string, the function does not know the
     * directory of the containing file. It skips the containment check and
     * leaves a relative include or an absolute `file:` include to the platform
     * file loader. A relative include resolves from the current working
     * directory in the Node.js build and against the page URL in the browser
     * build. The Node.js build reads an absolute `file:` URL as a local file.
     *
     * Rules are resolved one at a time in order. When an include fails, the
     * function rejects and does not fetch the remaining includes, so a started
     * download is never left unobserved.
     *
     * @param rules Array of rules.
     * @param filterOrigin Filter file URL origin, or `undefined` when the
     * directory is unknown. A `null` value is treated the same way.
     * @param definedExpressions An object with the defined expressions for conditions resolution.
     * These properties might be used in pre-processor directives (`#if`, etc.).
     * @param includePath URLs on the current include path, used to detect a cycle.
     *
     * @returns A promise that resolves with the rules in filter order.
     */
    const resolveIncludes = async (
        rules: string[],
        filterOrigin?: string,
        definedExpressions?: DefinedExpressions,
        includePath: Set<string> = new Set(),
    ): Promise<string[]> => {
        const result: string[] = [];
        // The rules are resolved one at a time on purpose. A promise for every
        // rule starts every download before the first promise is awaited. If an
        // include fails, the loop rejects and the remaining downloads are never
        // observed, so their failures become unhandled promise rejections. Also,
        // a promise for every rule freezes the Chromium browsers and the Electron
        // apps built on them when a filter has more than about 110 000 rules,
        // so `Promise.all` is not an option here. We can afford to resolve the
        // rules sequentially.
        for (let i = 0; i < rules.length; i += 1) {
            const rule = rules[i];

            if (rule.indexOf(INCLUDE_DIRECTIVE) !== 0) {
                result.push(rule);
                continue;
            }

            // eslint-disable-next-line no-await-in-loop
            const includedRules = await resolveInclude(
                rule,
                filterOrigin,
                definedExpressions,
                getContext(rules, i),
                includePath,
            );

            // Pushing the rules one by one avoids an argument limit for a large
            // include, and does not copy the rules collected so far.
            for (let j = 0; j < includedRules.length; j += 1) {
                result.push(includedRules[j]);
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

        // Get the absolute URL for an external file with a relative URL.
        const filterUrl = getFilterSourceUrl(url, filterUrlOrigin);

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
            downloadOptions.includePath,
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
     * @returns A promise that resolves with the rules after condition and include
     * resolution. The promise rejects when a condition or an include fails.
     * The conditions are validated only when `definedProperties` is passed.
     */
    const compile = async (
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
     * Gets filter rules from a local path or a `file:` URL and resolves
     * pre-processor directives.
     *
     * @param url Path to the local file or an absolute `file:` URL.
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

        const urlToLoad = getFilterSourceUrl(url, filterOrigin);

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
        const includesResult = await resolveIncludes(
            conditionsResult,
            urlOrigin,
            downloadOptions.definedExpressions,
            downloadOptions.includePath,
        );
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
        const logger = createLogger(options?.logger);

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
            includePath: createIncludePath(url),
        });

        // if 'allowEmptyResponse' option is not set, an empty filter will not be loaded.
        // only included filters can be empty, in this case.
        // if 'allowEmptyResponse' option is set, the empty file will be downloaded.
        if (
            result.filter
            && result.filter.join().trim() === ''
            && !options?.allowEmptyResponse
        ) {
            logger.error(`Response is empty for '${stripKnownUrlCredentials(url)}'`);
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
     * @param includePath URLs on the current include path, used to detect a cycle.
     *
     * @returns A Promise that resolves to the result of resolving the includes.
     */
    async function resolveConditionsAndIncludes(
        rawFilter: string,
        options: DownloadWithRawOptions,
        filterUrlOrigin?: string,
        includePath: Set<string> = new Set(),
    ): Promise<string[]> {
        const filter = splitFilter(rawFilter);
        const resolvedConditionsResult = resolveConditions(filter, options.definedExpressions, filterUrlOrigin);
        return resolveIncludes(
            resolvedConditionsResult,
            filterUrlOrigin,
            options.definedExpressions,
            includePath,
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

        const includePath = createIncludePath(url);

        const result = await downloadFilterRules(url, {
            filterOrigin: filterUrlOrigin,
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

        const includesResult = await resolveConditionsAndIncludes(
            result.rawFilter,
            options,
            getIncludeFilterOrigin(url, filterUrlOrigin),
            includePath,
        );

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
        options.force ??= false;

        const logger = createLogger(options.logger);
        const sanitizedUrl = stripKnownUrlCredentials(url);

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
                // The library emits its own messages through the consumer
                // logger, so diff-builder must not write to the console.
                verbose: false,
            });
        } catch (e) {
            if (e instanceof UnacceptableResponseError) {
                logger.debug(`Patch update failed for '${sanitizedUrl}', downloading the full filter`);

                const filter = await resolveConditionsAndIncludes(
                    options.rawFilter,
                    options,
                    getIncludeFilterOrigin(url, filterUrlOrigin),
                    createIncludePath(url),
                );

                return {
                    filter,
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
            logger.debug(
                `The filter has no '! Diff-Path:' directive, downloading the full filter for '${sanitizedUrl}'`,
            );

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

        // if nothing changed, then return the resolved result
        if (rawFilter === options.rawFilter) {
            logger.debug(`Update is not available for '${sanitizedUrl}'`);

            const filter = await resolveConditionsAndIncludes(
                options.rawFilter,
                options,
                getIncludeFilterOrigin(url, filterUrlOrigin),
                createIncludePath(url),
            );

            return {
                filter,
                rawFilter: options.rawFilter,
                headers,
            };
        }

        const resolveResult = await resolveConditionsAndIncludes(
            rawFilter,
            options,
            getIncludeFilterOrigin(url, filterUrlOrigin),
            createIncludePath(url),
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
    FiltersDownloaderLogger,
};
