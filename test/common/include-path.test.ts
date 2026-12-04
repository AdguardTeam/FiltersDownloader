import {
    describe,
    it,
    expect,
} from 'vitest';

import { resolveIncludePath } from '../../src/common/include-path';

interface IncludePathCase {
    name: string;
    includePath: string;
    filterOrigin: string;
    expected: string | null;
}

const remoteCases: IncludePathCase[] = [
    {
        name: 'resolves an include in the same directory',
        includePath: 'inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/inclusion.txt',
    },
    {
        name: 'resolves an include in a subdirectory',
        includePath: 'sub/inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/sub/inclusion.txt',
    },
    {
        name: 'resolves an include with a dot segment inside the directory',
        includePath: 'sub/../inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/inclusion.txt',
    },
    {
        name: 'collapses duplicate slashes',
        includePath: 'sub//inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/sub/inclusion.txt',
    },
    {
        name: 'ignores an include that escapes through the parent directory',
        includePath: '../secret.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'ignores an include with an encoded parent-directory segment',
        includePath: '%2e%2e/secret.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'ignores an include with a dot and an encoded parent-directory segment',
        includePath: '.%2e/secret.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'ignores an include with an encoded dot and a parent-directory segment',
        includePath: '%2e./secret.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'ignores an include with an encoded forward-slash separator',
        includePath: '..%2f..%2fsecret.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'ignores an include with an encoded backslash separator',
        includePath: '..%5c..%5csecret.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'resolves a root-absolute include inside the directory',
        includePath: '/inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/inclusion.txt',
    },
    {
        name: 'resolves a root-absolute include in a subdirectory',
        includePath: '/sub/inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/sub/inclusion.txt',
    },
    {
        name: 'ignores a root-absolute include that escapes the directory',
        includePath: '/../secret.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'ignores a root-absolute include with an encoded parent-directory segment',
        includePath: '/%2e%2e/secret.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'allows an encoded separator in the query',
        includePath: 'inclusion.txt?sig=ab%2Fcd',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/inclusion.txt?sig=ab%2Fcd',
    },
    {
        name: 'allows an encoded separator in the fragment',
        includePath: 'inclusion.txt#ab%2Fcd',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/inclusion.txt#ab%2Fcd',
    },
    {
        name: 'rejects an absolute URL that changes the origin',
        includePath: 'https://evil.example/inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        // A scheme without `//` is parsed as an absolute URL, so this case is
        // stopped only by the origin guard.
        name: 'rejects a path with another scheme that changes the origin',
        includePath: 'http:\\evil.example\\lists\\main\\inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
    {
        name: 'treats leading backslashes as a relative path',
        includePath: '\\\\evil.example\\inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/evil.example/inclusion.txt',
    },
    {
        name: 'treats a slash and a backslash prefix as a relative path',
        includePath: '/\\evil.example/inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: 'https://example.org/lists/main/evil.example/inclusion.txt',
    },
    {
        name: 'treats leading backslashes as a relative path at the origin root',
        includePath: '\\\\evil.example\\inclusion.txt',
        filterOrigin: 'https://example.org',
        expected: 'https://example.org/evil.example/inclusion.txt',
    },
    {
        name: 'resolves a relative include with a trailing slash in the origin',
        includePath: 'inclusion.txt',
        filterOrigin: 'https://example.org/lists/main/',
        expected: 'https://example.org/lists/main/inclusion.txt',
    },
    {
        name: 'ignores an escaping include with a trailing slash in the origin',
        includePath: '../secret.txt',
        filterOrigin: 'https://example.org/lists/main/',
        expected: null,
    },
    {
        name: 'resolves an include with a protocol-relative origin',
        includePath: 'inclusion.txt',
        filterOrigin: '//example.org/lists/main',
        expected: '//example.org/lists/main/inclusion.txt',
    },
    {
        name: 'keeps an explicit port of a protocol-relative origin',
        includePath: 'inclusion.txt',
        filterOrigin: '//example.org:80/lists/main',
        expected: '//example.org:80/lists/main/inclusion.txt',
    },
    {
        name: 'ignores an escaping include with a protocol-relative origin',
        includePath: '../secret.txt',
        filterOrigin: '//example.org/lists/main',
        expected: null,
    },
    {
        name: 'resolves an include against the origin root',
        includePath: 'inclusion.txt',
        filterOrigin: 'https://example.org',
        expected: 'https://example.org/inclusion.txt',
    },
];

const localCases: IncludePathCase[] = [
    {
        name: 'resolves an include in the same local directory',
        includePath: 'inclusion.txt',
        filterOrigin: '/tmp/dir',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves a local include in a subdirectory',
        includePath: 'sub/inclusion.txt',
        filterOrigin: '/tmp/dir',
        expected: 'sub/inclusion.txt',
    },
    {
        name: 'normalizes a local include with a dot segment',
        includePath: 'sub/../inclusion.txt',
        filterOrigin: '/tmp/dir',
        expected: 'inclusion.txt',
    },
    {
        name: 'collapses duplicate slashes in a local include',
        includePath: 'sub//inclusion.txt',
        filterOrigin: '/tmp/dir',
        expected: 'sub/inclusion.txt',
    },
    {
        name: 'normalizes a local include with a leading dot segment and duplicate slashes',
        includePath: './sub//inclusion.txt',
        filterOrigin: '/tmp/dir',
        expected: 'sub/inclusion.txt',
    },
    {
        name: 'ignores a local include that escapes through the parent directory',
        includePath: '../secret.txt',
        filterOrigin: '/tmp/dir',
        expected: null,
    },
    {
        name: 'ignores a local include with an encoded parent-directory segment',
        includePath: '%2e%2e/secret.txt',
        filterOrigin: '/tmp/dir',
        expected: null,
    },
    {
        name: 'resolves a root-absolute local include inside the filter directory',
        includePath: '/inclusion.txt',
        filterOrigin: '/tmp/dir',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves a root-absolute local include in a subdirectory',
        includePath: '/sub/inclusion.txt',
        filterOrigin: '/tmp/dir',
        expected: 'sub/inclusion.txt',
    },
    {
        name: 'resolves a Windows include in the same directory',
        includePath: 'inclusion.txt',
        filterOrigin: 'C:\\lists\\main',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves a Windows include in a subdirectory',
        includePath: 'sub\\inclusion.txt',
        filterOrigin: 'C:\\lists\\main',
        expected: 'sub\\inclusion.txt',
    },
    {
        name: 'keeps forward slashes for an include under a POSIX origin with a backslash',
        includePath: 'sub/inc.txt',
        filterOrigin: '/data/a\\b/filters',
        expected: 'sub/inc.txt',
    },
    {
        name: 'keeps forward slashes for a deeper include under a POSIX origin with a backslash',
        includePath: 'sub/dir/inc.txt',
        filterOrigin: '/data/a\\b/filters',
        expected: 'sub/dir/inc.txt',
    },
    {
        name: 'keeps forward slashes for an include under a forward-slash Windows drive origin',
        includePath: 'sub/inc.txt',
        filterOrigin: 'C:/data/filters',
        expected: 'sub/inc.txt',
    },
    {
        name: 'treats a backslash-only relative origin as a Windows path',
        includePath: 'sub/inc.txt',
        filterOrigin: 'a\\b',
        expected: 'sub\\inc.txt',
    },
    {
        name: 'resolves a forward-slash include under a Windows drive origin',
        includePath: 'sub/inc.txt',
        filterOrigin: 'C:\\data\\filters',
        expected: 'sub\\inc.txt',
    },
    {
        name: 'resolves a forward-slash include under a UNC origin',
        includePath: 'sub/inc.txt',
        filterOrigin: '\\\\server\\share\\filters',
        expected: 'sub\\inc.txt',
    },
    {
        name: 'ignores a Windows include that escapes the directory',
        includePath: '..\\secret.txt',
        filterOrigin: 'C:\\lists\\main',
        expected: null,
    },
    {
        name: 'resolves an absolute file URL include under a Windows local path origin',
        includePath: 'file:///C:/lists/main/inclusion.txt',
        filterOrigin: 'C:\\lists\\main',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an absolute file URL include in a subdirectory under a Windows local path origin',
        includePath: 'file:///C:/lists/main/sub/inclusion.txt',
        filterOrigin: 'C:\\lists\\main',
        expected: 'sub\\inclusion.txt',
    },
    {
        name: 'ignores an absolute file URL include outside a Windows local path origin',
        includePath: 'file:///C:/lists/secret.txt',
        filterOrigin: 'C:\\lists\\main',
        expected: null,
    },
    {
        name: 'resolves an absolute file URL include inside a UNC origin share',
        includePath: 'file://server/share/lists/main/inclusion.txt',
        filterOrigin: '\\\\server\\share\\lists\\main',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an absolute file URL include in a UNC origin subdirectory',
        includePath: 'file://server/share/lists/main/sub/inclusion.txt',
        filterOrigin: '\\\\server\\share\\lists\\main',
        expected: 'sub\\inclusion.txt',
    },
    {
        name: 'ignores an absolute file URL include outside a UNC origin share',
        includePath: 'file://server/share/lists/secret.txt',
        filterOrigin: '\\\\server\\share\\lists\\main',
        expected: null,
    },
    {
        name: 'ignores an absolute file URL include on another server of a UNC origin',
        includePath: 'file://other/share/lists/main/inclusion.txt',
        filterOrigin: '\\\\server\\share\\lists\\main',
        expected: null,
    },
    {
        name: 'resolves a relative include in a Windows drive root',
        includePath: 'inclusion.txt',
        filterOrigin: 'C:',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an absolute file URL include in a Windows drive root',
        includePath: 'file:///C:/inclusion.txt',
        filterOrigin: 'C:',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an include in the current directory',
        includePath: 'inclusion.txt',
        filterOrigin: '.',
        expected: 'inclusion.txt',
    },
    {
        name: 'ignores an escaping include in the current directory',
        includePath: '../secret.txt',
        filterOrigin: '.',
        expected: null,
    },
    {
        name: 'ignores a doubly escaping include in the current directory',
        includePath: '../../secret.txt',
        filterOrigin: '.',
        expected: null,
    },
    {
        name: 'resolves an include with an empty origin',
        includePath: 'inclusion.txt',
        filterOrigin: '',
        expected: 'inclusion.txt',
    },
    {
        name: 'ignores an escaping include with an empty origin',
        includePath: '../secret.txt',
        filterOrigin: '',
        expected: null,
    },
    {
        name: 'resolves an include inside a relative parent directory',
        includePath: 'inclusion.txt',
        filterOrigin: '..',
        expected: 'inclusion.txt',
    },
    {
        name: 'ignores an include that escapes a relative parent directory',
        includePath: '../inclusion.txt',
        filterOrigin: '..',
        expected: null,
    },
    {
        name: 'resolves a dot segment in a relative directory',
        includePath: 'sub/../inclusion.txt',
        filterOrigin: 'lists/main',
        expected: 'inclusion.txt',
    },
    {
        name: 'ignores an include that escapes a relative directory',
        includePath: '../inclusion.txt',
        filterOrigin: 'lists/main',
        expected: null,
    },
    {
        name: 'resolves an include in a file URL directory',
        includePath: 'inclusion.txt',
        filterOrigin: 'file:///filters',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves a file URL include in a subdirectory',
        includePath: 'sub/inclusion.txt',
        filterOrigin: 'file:///filters',
        expected: 'sub/inclusion.txt',
    },
    {
        name: 'resolves a root-absolute file URL include inside the directory',
        includePath: '/inclusion.txt',
        filterOrigin: 'file:///filters',
        expected: 'inclusion.txt',
    },
    {
        name: 'ignores a file URL include that escapes the directory',
        includePath: '../secret.txt',
        filterOrigin: 'file:///filters',
        expected: null,
    },
    {
        name: 'ignores a file URL include with an encoded parent-directory segment',
        includePath: '%2e%2e/secret.txt',
        filterOrigin: 'file:///filters',
        expected: null,
    },
    {
        name: 'encodes a relative include with a hash under a file URL origin',
        includePath: 'a#b.txt',
        filterOrigin: 'file:///filters',
        expected: 'a%23b.txt',
    },
    {
        name: 'encodes a relative include with a question mark under a file URL origin',
        includePath: 'a?b.txt',
        filterOrigin: 'file:///filters',
        expected: 'a%3Fb.txt',
    },
    {
        name: 'encodes a relative include with a percent sign under a file URL origin',
        includePath: '100%.txt',
        filterOrigin: 'file:///filters',
        expected: '100%25.txt',
    },
    {
        name: 'encodes a relative include with an encoded percent sign under a file URL origin',
        includePath: 'a%20b.txt',
        filterOrigin: 'file:///filters',
        expected: 'a%2520b.txt',
    },
    {
        name: 'encodes a relative include with a space under a file URL origin',
        includePath: 'a b.txt',
        filterOrigin: 'file:///filters',
        expected: 'a%20b.txt',
    },
    {
        name: 'resolves an include in a Windows file URL directory',
        includePath: 'inclusion.txt',
        filterOrigin: 'file:///C:/lists/main',
        expected: 'inclusion.txt',
    },
    {
        name: 'keeps forward slashes in a relative include under a file URL origin with a backslash',
        includePath: 'inner/inclusion.txt',
        filterOrigin: 'file:///C:/lists\\main',
        expected: 'inner/inclusion.txt',
    },
    {
        name: 'keeps forward slashes in an absolute file URL include under an origin with a backslash',
        includePath: 'file:///C:/lists/main/inner/inclusion.txt',
        filterOrigin: 'file:///C:/lists\\main',
        expected: 'inner/inclusion.txt',
    },
    {
        name: 'resolves an include in the file URL origin root',
        includePath: 'inclusion.txt',
        filterOrigin: 'file://',
        expected: 'inclusion.txt',
    },
    {
        name: 'ignores an include that escapes the file URL origin root',
        includePath: '../secret.txt',
        filterOrigin: 'file://',
        expected: null,
    },
    {
        name: 'resolves an absolute file URL include inside the directory',
        includePath: 'file:///filters/inclusion.txt',
        filterOrigin: 'file:///filters',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an absolute file URL include in a subdirectory',
        includePath: 'file:///filters/sub/inclusion.txt',
        filterOrigin: 'file:///filters',
        expected: 'sub/inclusion.txt',
    },
    {
        name: 'resolves an absolute file URL include with a localhost origin',
        includePath: 'file:///filters/inclusion.txt',
        filterOrigin: 'file://localhost/filters',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an absolute file URL include with an encoded space',
        includePath: 'file:///filters/in%20cluded.txt',
        filterOrigin: 'file:///filters',
        expected: 'in%20cluded.txt',
    },
    {
        name: 'keeps an encoded hash in an absolute file URL include',
        includePath: 'file:///filters/a%23b.txt',
        filterOrigin: 'file:///filters',
        expected: 'a%23b.txt',
    },
    {
        name: 'keeps an encoded question mark in an absolute file URL include',
        includePath: 'file:///filters/a%3Fb.txt',
        filterOrigin: 'file:///filters',
        expected: 'a%3Fb.txt',
    },
    {
        name: 'keeps an encoded percent sign in an absolute file URL include',
        includePath: 'file:///filters/100%25.txt',
        filterOrigin: 'file:///filters',
        expected: '100%25.txt',
    },
    {
        name: 'resolves a single-slash file URL include inside the directory',
        includePath: 'file:/filters/inclusion.txt',
        filterOrigin: 'file:///filters',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an absolute file URL include with a single-slash origin',
        includePath: 'file:///filters/sub/inclusion.txt',
        filterOrigin: 'file:/filters',
        expected: 'sub/inclusion.txt',
    },
    {
        name: 'treats a file:-prefixed name as a relative include',
        includePath: 'file:notes.txt',
        filterOrigin: 'file:///filters',
        expected: 'file:notes.txt',
    },
    {
        name: 'ignores an absolute file URL include outside the directory',
        includePath: 'file:///other/inclusion.txt',
        filterOrigin: 'file:///filters',
        expected: null,
    },
    {
        name: 'ignores an absolute file URL include with an encoded parent-directory segment',
        includePath: 'file:///filters/%2e%2e/secret.txt',
        filterOrigin: 'file:///filters',
        expected: null,
    },
    {
        name: 'ignores an absolute file URL include with an encoded separator',
        includePath: 'file:///filters%2f..%2fsecret.txt',
        filterOrigin: 'file:///filters',
        expected: null,
    },
    {
        name: 'ignores an absolute file URL include with a double-encoded parent-directory segment',
        includePath: 'file:///filters/%252e%252e/secret.txt',
        filterOrigin: 'file:///filters',
        expected: null,
    },
    {
        name: 'ignores an absolute file URL include with a different host',
        includePath: 'file://host/filters/inclusion.txt',
        filterOrigin: 'file:///filters',
        expected: null,
    },
    {
        name: 'resolves an absolute file URL include on the same host',
        includePath: 'file://host/share/inclusion.txt',
        filterOrigin: 'file://host/share',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an absolute Windows file URL include with a different drive case',
        includePath: 'file:///C:/Lists/Main/inclusion.txt',
        filterOrigin: 'file:///c:/lists/main',
        expected: 'inclusion.txt',
    },
    {
        name: 'resolves an absolute Windows file URL include in a subdirectory',
        includePath: 'file:///C:/lists/main/sub/inclusion.txt',
        filterOrigin: 'file:///C:/lists/main',
        expected: 'sub/inclusion.txt',
    },
];

const mixedOriginCases: IncludePathCase[] = [
    {
        name: 'ignores an absolute file URL include with a non-file origin',
        includePath: 'file:///filters/inclusion.txt',
        filterOrigin: 'https://example.org/lists/main',
        expected: null,
    },
];

describe('resolveIncludePath', () => {
    describe('remote origins', () => {
        it.each(remoteCases)('$name', ({ includePath, filterOrigin, expected }) => {
            expect(resolveIncludePath(includePath, filterOrigin)).toBe(expected);
        });
    });

    describe('local origins', () => {
        it.each(localCases)('$name', ({ includePath, filterOrigin, expected }) => {
            expect(resolveIncludePath(includePath, filterOrigin)).toBe(expected);
        });
    });

    describe('mixed origins', () => {
        it.each(mixedOriginCases)('$name', ({ includePath, filterOrigin, expected }) => {
            expect(resolveIncludePath(includePath, filterOrigin)).toBe(expected);
        });
    });
});
