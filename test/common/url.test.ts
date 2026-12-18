import { describe, expect, it } from 'vitest';

import {
    parseUrlCredentials,
    redactErrorCredentials,
    redactUrlCredentials,
    serializeUrlWithExplicitPort,
    startsWithUserinfo,
    stripKnownUrlCredentials,
    stripUrlCredentials,
} from '../../src/common/url';
import differentialCases from './url-credential-corpus.json';

/**
 * A recorded differential case: an input and the output of every credential
 * function for that input.
 */
type DifferentialCase = [
    /** Input value passed to every credential function. */
    input: string,
    /** Recorded output of {@link stripKnownUrlCredentials}. */
    known: string,
    /** Recorded output of {@link stripUrlCredentials} in the default mode. */
    defaultMode: string,
    /** Recorded output of {@link stripUrlCredentials} in the scheme-less mode. */
    schemaless: string,
    /** Recorded output of {@link parseUrlCredentials}. */
    parsed: ReturnType<typeof parseUrlCredentials>,
    /** Recorded output of {@link redactUrlCredentials}. */
    redactUrl: string,
    /** Recorded output of {@link redactErrorCredentials}. */
    redactError: unknown,
];

/**
 * Checks that a corpus row has the recorded differential case shape.
 *
 * @param row Value from the JSON corpus.
 *
 * @returns `true` if the row is a valid differential case.
 */
const isDifferentialCase = (row: unknown): row is DifferentialCase => {
    if (!Array.isArray(row) || row.length !== 7) {
        return false;
    }

    return typeof row[0] === 'string'
        && typeof row[1] === 'string'
        && typeof row[2] === 'string'
        && typeof row[3] === 'string'
        && typeof row[4] === 'object'
        && row[4] !== null
        && typeof row[5] === 'string'
        && typeof row[6] === 'string';
};

/**
 * Validates every row of the recorded differential corpus.
 *
 * @param rows Corpus data loaded from JSON.
 *
 * @returns Valid differential cases.
 *
 * @throws If the corpus is not an array or a row is malformed.
 */
const parseDifferentialCases = (rows: unknown): DifferentialCase[] => {
    if (!Array.isArray(rows)) {
        throw new Error('The differential corpus must be an array.');
    }

    return rows.map((row) => {
        if (!isDifferentialCase(row)) {
            throw new Error(`Malformed differential corpus row: ${JSON.stringify(row)}`);
        }

        return row;
    });
};

const DIFFERENTIAL_CASES = parseDifferentialCases(differentialCases);

const PARSE_CASES = [
    {
        name: 'a url without userinfo',
        url: 'https://example.org/filter.txt',
        expected: { url: 'https://example.org/filter.txt' },
    },
    {
        name: 'a username and a password',
        url: 'https://user:password@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user', password: 'password' },
        },
    },
    {
        name: 'a username without a password',
        url: 'https://user@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user', password: '' },
        },
    },
    {
        name: 'an empty userinfo',
        url: 'https://@example.org/filter.txt',
        expected: { url: 'https://example.org/filter.txt' },
    },
    {
        name: 'an empty username and password',
        url: 'https://:@example.org/filter.txt',
        expected: { url: 'https://example.org/filter.txt' },
    },
    {
        name: 'a protocol-relative url',
        url: '//user:password@example.org/filter.txt',
        expected: {
            url: '//example.org/filter.txt',
            credentials: { username: 'user', password: 'password' },
        },
    },
    {
        name: 'percent-encoded credentials',
        url: 'https://user%40name:p%40ss@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user@name', password: 'p@ss' },
        },
    },
    {
        name: 'malformed percent-encoding',
        url: 'https://user%zz:password@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user%zz', password: 'password' },
        },
    },
    {
        name: 'a literal percent sign in the password',
        url: 'https://user:50% off@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user', password: '50% off' },
        },
    },
    {
        name: 'a literal percent sign in the username',
        url: 'https://p%ss^word:password@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'p%ss^word', password: 'password' },
        },
    },
    {
        name: 'an at sign in the path',
        url: 'https://example.org/user@example.org/filter.txt',
        expected: { url: 'https://example.org/user@example.org/filter.txt' },
    },
    {
        name: 'an at sign in the query',
        url: 'https://example.org/filter.txt?email=user@example.org',
        expected: { url: 'https://example.org/filter.txt?email=user@example.org' },
    },
    {
        name: 'a backslash after the host',
        url: 'http://A\\@B/filter.txt',
        expected: { url: 'http://A\\@B/filter.txt' },
    },
    {
        name: 'a url with one slash after the scheme',
        url: 'https:/user:password@example.org/filter.txt',
        expected: {
            url: 'https:/example.org/filter.txt',
            credentials: { username: 'user', password: 'password' },
        },
    },
    {
        name: 'a url without slashes after the scheme',
        url: 'https:user:password@example.org/filter.txt',
        expected: {
            url: 'https:example.org/filter.txt',
            credentials: { username: 'user', password: 'password' },
        },
    },
    {
        name: 'a url with backslashes after the scheme',
        url: 'https:\\user:password@example.org\\filter.txt',
        expected: {
            url: 'https:\\example.org\\filter.txt',
            credentials: { username: 'user', password: 'password' },
        },
    },
    {
        name: 'a url with three slashes after the scheme',
        url: 'https:///user:password@example.org/filter.txt',
        expected: {
            url: 'https:///example.org/filter.txt',
            credentials: { username: 'user', password: 'password' },
        },
    },
    {
        name: 'a question mark in the password',
        url: 'https://user:pa?ss@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user', password: 'pa?ss' },
        },
    },
    {
        name: 'a hash in the password',
        url: 'https://user:pa#ss@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user', password: 'pa#ss' },
        },
    },
    {
        name: 'a space in the password',
        url: 'https://user:pa ss@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user', password: 'pa ss' },
        },
    },
    {
        name: 'a space in the username',
        url: 'https://user name:password@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user name', password: 'password' },
        },
    },
    {
        // The parser removes the newline before it reads the authority, so the
        // newline must not end the candidate for the host check.
        name: 'a newline after a special-scheme userinfo',
        url: 'wss:a:b@\nfirst.last:2024#S1 @',
        expected: {
            url: 'wss:',
            credentials: { username: 'a', password: 'b' },
        },
    },
    {
        name: 'a hash at the start of the password',
        url: 'https://admin:#Secret1@example.org/list.txt',
        expected: {
            url: 'https://example.org/list.txt',
            credentials: { username: 'admin', password: '#Secret1' },
        },
    },
    {
        name: 'a question mark at the start of the password',
        url: 'https://admin:?Secret1@example.org/list.txt',
        expected: {
            url: 'https://example.org/list.txt',
            credentials: { username: 'admin', password: '?Secret1' },
        },
    },
    {
        name: 'a protocol-relative hash at the start of the password',
        url: '//admin:#Secret1@example.org/list.txt',
        expected: {
            url: '//example.org/list.txt',
            credentials: { username: 'admin', password: '#Secret1' },
        },
    },
    {
        name: 'a hash at the start of the password and a single-label host',
        url: 'https://admin:#Secret1@localhost/list.txt',
        expected: {
            url: 'https://localhost/list.txt',
            credentials: { username: 'admin', password: '#Secret1' },
        },
    },
    {
        name: 'a question mark at the start of the password and a single-label host',
        url: 'https://admin:?Secret1@localhost/list.txt',
        expected: {
            url: 'https://localhost/list.txt',
            credentials: { username: 'admin', password: '?Secret1' },
        },
    },
    {
        name: 'a protocol-relative hash at the start of the password and a single-label host',
        url: '//admin:#Secret1@localhost/list.txt',
        expected: {
            url: '//localhost/list.txt',
            credentials: { username: 'admin', password: '#Secret1' },
        },
    },
    {
        name: 'a hash at the start of the password and a single-label host with a path',
        url: 'http://user:#pw@fileserver/list.txt',
        expected: {
            url: 'http://fileserver/list.txt',
            credentials: { username: 'user', password: '#pw' },
        },
    },
    {
        name: 'a question mark at the start of the password and a single-label host with a path',
        url: 'http://user:?pw@fileserver/list.txt',
        expected: {
            url: 'http://fileserver/list.txt',
            credentials: { username: 'user', password: '?pw' },
        },
    },
    {
        name: 'a hash at the start of the password and a single-label host with a query',
        url: 'http://user:#Secret1@fileserver?format=adblock',
        expected: {
            url: 'http://fileserver?format=adblock',
            credentials: { username: 'user', password: '#Secret1' },
        },
    },
    {
        name: 'a question mark at the start of the password and a single-label host with a query',
        url: 'http://user:?Secret1@fileserver?format=adblock',
        expected: {
            url: 'http://fileserver?format=adblock',
            credentials: { username: 'user', password: '?Secret1' },
        },
    },
    {
        name: 'a hash at the start of the password and a single-label host at the end of the value',
        url: 'http://user:#Secret1@fileserver',
        expected: {
            url: 'http://fileserver',
            credentials: { username: 'user', password: '#Secret1' },
        },
    },
    {
        name: 'a hash at the start of the password and a single-label host with a fragment',
        url: 'http://user:#Secret1@fileserver#section',
        expected: {
            url: 'http://fileserver#section',
            credentials: { username: 'user', password: '#Secret1' },
        },
    },
    {
        // A single-label host with an empty port is ambiguous with malformed
        // userinfo, so a valid URL with an at sign in the query is read as
        // credentials. A credential leak is worse than a wrong request target
        // for this rare form.
        name: 'an empty port on a single-label host and an at sign in the query',
        url: 'http://localhost:?token=a@b',
        expected: {
            url: 'http://b',
            credentials: { username: 'localhost', password: '?token=a' },
        },
    },
    {
        name: 'an at sign and a space in the password',
        url: 'https://user:pa@ss word@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user', password: 'pa@ss word' },
        },
    },
    {
        name: 'an at sign in the userinfo',
        url: 'https://user:p@ss@example.org/filter.txt',
        expected: {
            url: 'https://example.org/filter.txt',
            credentials: { username: 'user', password: 'p@ss' },
        },
    },
    {
        name: 'an at sign in the query without a path',
        url: 'https://example.org?email=user@example.org',
        expected: { url: 'https://example.org?email=user@example.org' },
    },
    {
        name: 'a port and an at sign in the query',
        url: 'https://example.org:8080?x@y',
        expected: { url: 'https://example.org:8080?x@y' },
    },
    {
        name: 'an empty port and an at sign in the query',
        url: 'http://example.org:?token=a@b',
        expected: { url: 'http://example.org:?token=a@b' },
    },
    {
        name: 'an empty port and an at sign in a query value with a path',
        url: 'http://example.org:?token=a@b/path',
        expected: { url: 'http://example.org:?token=a@b/path' },
    },
    {
        name: 'an empty port and a dotted value after the at sign',
        url: 'https://example.org:?email=user@example.com',
        expected: { url: 'https://example.org:?email=user@example.com' },
    },
    {
        name: 'an empty port and a dotted value after the at sign in a fragment',
        url: 'http://example.org:#x@y.z/p',
        expected: { url: 'http://example.org:#x@y.z/p' },
    },
    {
        name: 'a port and credentials in the query',
        url: 'https://example.org:8443?token=user@example.org',
        expected: { url: 'https://example.org:8443?token=user@example.org' },
    },
    {
        name: 'an ipv6 authority and an at sign in the query',
        url: 'https://[::1]:8080?x@y',
        expected: { url: 'https://[::1]:8080?x@y' },
    },
    {
        name: 'credentials and an at sign in the query without a path',
        url: 'https://user:password@example.org?email=user@example.com',
        expected: {
            url: 'https://example.org?email=user@example.com',
            credentials: { username: 'user', password: 'password' },
        },
    },
    {
        name: 'credentials and an at sign in the fragment without a path',
        url: 'https://user:password@example.org#user@example.com',
        expected: {
            url: 'https://example.org#user@example.com',
            credentials: { username: 'user', password: 'password' },
        },
    },
    {
        name: 'a username and an at sign in the query without a path',
        url: 'https://user@example.org?email=user2@example.com',
        expected: {
            url: 'https://example.org?email=user2@example.com',
            credentials: { username: 'user', password: '' },
        },
    },
    {
        name: 'an at sign in the password and in the query',
        url: 'https://user:p@ss@example.org?x=@y',
        expected: {
            url: 'https://example.org?x=@y',
            credentials: { username: 'user', password: 'p@ss' },
        },
    },
    {
        name: 'a protocol-relative port and an at sign in the query',
        url: '//example.org:8080?x@y',
        expected: { url: '//example.org:8080?x@y' },
    },
    {
        name: 'a protocol-relative port and an at sign in the fragment',
        url: '//example.org:8080#x@y',
        expected: { url: '//example.org:8080#x@y' },
    },
    {
        name: 'a protocol-relative ipv6 authority and an at sign in the query',
        url: '//[::1]:8080?x@y',
        expected: { url: '//[::1]:8080?x@y' },
    },
];

describe('parseUrlCredentials', () => {
    it.each(PARSE_CASES)('parses $name', ({ url, expected }) => {
        expect(parseUrlCredentials(url)).toEqual(expected);
    });

    it.each([
        'https:/user:password@example.org/filter.txt',
        'https:user:password@example.org/filter.txt',
        'https:\\user:password@example.org\\filter.txt',
        'https:///user:password@example.org/filter.txt',
    ])('returns a url that fetch accepts for %s', (url) => {
        const parsedUrl = parseUrlCredentials(url).url;

        expect(new URL(parsedUrl).href).toBe('https://example.org/filter.txt');
    });

    it.each([
        'icon@2x.png',
        'user@host/filter.txt',
        'mailto:someone@example.com',
        'C:\\dir@x\\f.txt',
    ])('does not treat %s as credentials', (url) => {
        expect(parseUrlCredentials(url)).toEqual({ url });
        expect(stripUrlCredentials(url)).toBe(url);
    });

    it.each([
        'https://admin:2024#Secret1@example.org/list.txt',
        'https://admin:2024?Secret1@example.org/list.txt',
    ])('leaves a password that starts with digits and contains ? or # unchanged: %s', (url) => {
        expect(parseUrlCredentials(url)).toEqual({ url });
    });
});

describe('stripUrlCredentials', () => {
    it.each(PARSE_CASES)('returns the url without userinfo for $name', ({ url, expected }) => {
        expect(stripUrlCredentials(url)).toBe(expected.url);
    });

    it('removes credentials from a url inside a path', () => {
        const pathWithUrl = '/filters/https:/user:pa"ss-secret@example.org/filter.txt';

        expect(stripUrlCredentials(pathWithUrl))
            .toBe('/filters/https:/example.org/filter.txt');
    });

    it('removes credentials from a url inside a windows path', () => {
        const pathWithUrl = 'C:\\filters\\https:\\user:pa"ss-secret@example.org\\filter.txt';

        expect(stripUrlCredentials(pathWithUrl))
            .toBe('C:\\filters\\https:\\example.org\\filter.txt');
    });

    it('removes credentials from the first embedded url that has them', () => {
        const pathWithUrls = '/filters/https://example.org/https:/user:pa"ss-secret@example.org/filter.txt';

        expect(stripUrlCredentials(pathWithUrls))
            .toBe('/filters/https://example.org/https:/example.org/filter.txt');
    });

    it('removes credentials from every embedded url', () => {
        const line = '! a https://user:pa"ss1@a.org/x https://user:pa\'ss2@b.org/y';

        expect(stripUrlCredentials(line)).toBe('! a https://a.org/x https://b.org/y');
    });

    it('removes credentials from an url at the start and an embedded url', () => {
        const line = 'https://user:pa"ss1@a.org/x https://user:pa\'ss2@b.org/y';

        expect(stripUrlCredentials(line)).toBe('https://a.org/x https://b.org/y');
    });

    it.each([
        {
            name: 'a scriptlet rule',
            rule: "estuary.dev#%#//scriptlet('set-local-storage-item', "
                + "'@estuary/closeBlogPostPopup/blogPostPopup_2025/03/12', '1')",
        },
        {
            name: 'an xpath rule',
            rule: 'hulu.com##+js(xml-prune, xpath(//*[name()="Period"][starts-with(@id,"ad")]))',
        },
    ])('keeps rule syntax without credentials for $name', ({ rule }) => {
        expect(stripUrlCredentials(rule)).toBe(rule);
    });

    it('returns a long text with many urls unchanged', () => {
        const text = `${'https://example.org/x '.repeat(9000)}x@`;

        expect(stripUrlCredentials(text)).toBe(text);
    });

    it('removes credentials from a long text with many urls', () => {
        const unit = 'https://u:p@a/';

        expect(stripUrlCredentials(unit.repeat(4000))).toBe('https://a/'.repeat(4000));
    });

    it.each([
        {
            input: 'ftp:x:secret@example.org',
            expected: 'ftp:example.org',
        },
        {
            input: 'ws:x:secret@example.org',
            expected: 'ws:example.org',
        },
        {
            input: 'wss:x:secret@example.org',
            expected: 'wss:example.org',
        },
        {
            // The candidate has no host, so only the malformed form can match.
            input: 'ftp:admin:#Secret1@localhost/x',
            expected: 'ftp:localhost/x',
        },
        {
            input: 'file:user:pass@host',
            expected: 'file:user:pass@host',
        },
        {
            input: 'data:text/plain,x@y',
            expected: 'data:text/plain,x@y',
        },
        {
            input: 'ftps:x:secret@example.org',
            expected: 'ftps:x:secret@example.org',
        },
    ])('classifies the scheme of $input', ({ input, expected }) => {
        expect(stripUrlCredentials(input)).toBe(expected);
    });

    it.each([
        {
            name: 'a digit-first hash password',
            url: 'https://admin:2024#Secret1@example.org/list.txt',
            expected: 'https://example.org/list.txt',
        },
        {
            // The username is empty, so the scheme prefix must not give back
            // one of its slashes to satisfy the username part of the pattern.
            name: 'a digit-first hash password without a username',
            url: 'https://:2024#Secret1@example.org/f.txt',
            expected: 'https://example.org/f.txt',
        },
        {
            name: 'a digit-first hash password without a username and with one slash',
            url: 'https:/:2024#Secret1@example.org/f.txt',
            expected: 'https:/example.org/f.txt',
        },
        {
            name: 'a digit-first question mark password',
            url: 'https://admin:2024?Secret1@example.org/list.txt',
            expected: 'https://example.org/list.txt',
        },
        {
            // Digits that overflow the port range make the candidate
            // unparsable, so the redaction reads the digit-first form without
            // the parser.
            name: 'a digit-first hash password with digits that overflow the port range',
            url: 'https://admin:20241117#Secret1@example.org/list.txt',
            expected: 'https://example.org/list.txt',
        },
        {
            name: 'a digit-first question mark password with digits that overflow the port range',
            url: 'https://admin:20241117?Secret1@example.org/list.txt',
            expected: 'https://example.org/list.txt',
        },
        {
            name: 'a protocol-relative digit-first hash password',
            url: '//admin:2024#Secret1@example.org/list.txt',
            expected: '//example.org/list.txt',
        },
        {
            name: 'a digit-first hash password and a single-label host with a numeric port',
            url: 'https://fileserver:8080#x@example.org',
            expected: 'https://example.org',
        },
        {
            name: 'a digit-first question mark password and a single-label host with a numeric port',
            url: 'https://fileserver:8080?x@example.org',
            expected: 'https://example.org',
        },
        {
            name: 'a digit-first hash password and a single-label host with a path',
            url: 'https://admin:2024#Secret1@fileserver/list.txt',
            expected: 'https://fileserver/list.txt',
        },
        {
            name: 'a digit-first hash password and a single-label host with a query',
            url: 'https://admin:2024#Secret1@fileserver?format=adblock',
            expected: 'https://fileserver?format=adblock',
        },
        {
            name: 'a digit-first hash password and a single-label host at the end of the value',
            url: 'https://admin:2024#Secret1@fileserver',
            expected: 'https://fileserver',
        },
        {
            name: 'a digit-first hash password and a second at sign in the query',
            url: 'https://admin:2024#Secret1@example.org?a@b',
            expected: 'https://example.org?a@b',
        },
        {
            name: 'a digit-first hash password and an email query',
            url: 'https://admin:2024#Secret1@example.org?email=user@example.com',
            expected: 'https://example.org?email=user@example.com',
        },
        {
            name: 'a digit-first password with an at sign and an email query',
            url: 'https://admin:2024#Se@cret@example.org?email=user@example.com',
            expected: 'https://example.org?email=user@example.com',
        },
        {
            name: 'a digit-first password with an at sign and a query at sign',
            url: 'https://admin:2024#Se@cret@example.org?a@b',
            expected: 'https://example.org?a@b',
        },
        {
            name: 'a digit-first hash password and a path at sign',
            url: 'https://admin:2024#Secret1@example.org/a@b',
            expected: 'https://example.org/a@b',
        },
        {
            name: 'a digit-first password with an at sign and a path at sign',
            url: 'https://admin:2024#Se@cret@example.org/a@b',
            expected: 'https://example.org/a@b',
        },
        {
            name: 'a single-label host with a numeric port and a second at sign in the query',
            url: 'https://fileserver:8080?x@example.org&y@z',
            expected: 'https://z',
        },
        {
            name: 'a localhost digit-first hash password',
            url: 'https://localhost:2024#Secret1@example.org/f.txt',
            expected: 'https://example.org/f.txt',
        },
        {
            name: 'a localhost digit-first question mark password',
            url: 'https://localhost:2024?Secret1@example.org/f.txt',
            expected: 'https://example.org/f.txt',
        },
        {
            // `localhost` is treated as a username even though it can be a
            // host, because a leak is worse than a wrong host in display text.
            name: 'a valid localhost url with a port and an at sign in the fragment',
            url: 'https://localhost:8080#contact@example.org',
            expected: 'https://example.org',
        },
        {
            // A password can contain `/` after `?` or `#`, so the candidate
            // does not stop at a path separator.
            name: 'a digit-first hash password with a slash',
            url: 'https://admin:2024#Se/cret@example.org/f.txt',
            expected: 'https://example.org/f.txt',
        },
        {
            name: 'a digit-first question mark password with a slash',
            url: 'https://admin:2024?Se/cret@example.org/f.txt',
            expected: 'https://example.org/f.txt',
        },
        {
            name: 'a digit-first hash password with a backslash',
            url: 'https://admin:2024#Se\\cret@example.org/f.txt',
            expected: 'https://example.org/f.txt',
        },
        {
            // The username is empty and the password contains a slash, so
            // neither the broad match nor a username-first digit-first match
            // can find the at sign. The optional username covers the form.
            name: 'a digit-first hash password with a slash and no username',
            url: 'https://:2024#Se/cret@example.org',
            expected: 'https://example.org',
        },
        {
            name: 'a digit-first question mark password with a slash and no username',
            url: 'https://:2024?Se/cret@example.org',
            expected: 'https://example.org',
        },
        {
            name: 'a digit-first hash password with a backslash and no username',
            url: 'https://:2024#Se\\cret@example.org',
            expected: 'https://example.org',
        },
        {
            // A later at sign can belong to the password, so the redaction
            // ends at it even though no host remains after it. Falling back to
            // the first at sign would keep `example.org,admin` in the text.
            name: 'a digit-first hash password and an at sign at the end of the value',
            url: 'https://admin:2024#Secret1@example.org,admin@',
            expected: 'https://',
        },
        {
            // The text between the at signs is part of the password, so the
            // whole token is removed rather than leaving `cret@` behind.
            name: 'a digit-first password that ends with an at sign',
            url: 'https://admin:2024#Se@cret@',
            expected: 'https://',
        },
    ])('removes $name from display text', ({ url, expected }) => {
        expect(stripUrlCredentials(url)).toBe(expected);
    });

    it('removes a digit-first password that contains an at sign', () => {
        // The redaction ends at the last at sign in the URL token, so a
        // password that itself contains an at sign is removed too.
        expect(stripUrlCredentials('https://admin:2024#Se@cret@example.org/f.txt'))
            .toBe('https://example.org/f.txt');
    });

    it('keeps prose after a digit-first url', () => {
        // The greedy broad match used to end at the last at sign before `/`,
        // which swallowed the prose up to the email address.
        expect(stripUrlCredentials('Failed: https://admin:2024#Secret1@example.org and user@example.com'))
            .toBe('Failed: https://example.org and user@example.com');
    });

    it('removes a digit-first password that contains a space and an at sign', () => {
        // The first at sign is followed by a space, so the text after it is
        // not a URL tail. The text between the at signs can be part of a
        // password, so the redaction ends at the last at sign in the text.
        expect(stripUrlCredentials('https://admin:2024#Se@ cret@example.org'))
            .toBe('https://example.org');
    });

    it('swallows prose when the first at sign is followed by a space and a later at sign follows', () => {
        // The text between the URL and the at sign that becomes the separator
        // can be part of a password, so it is removed. Here a later at sign
        // follows the space, so the redaction ends at that at sign. The host
        // of the result can be wrong, but no password part remains.
        expect(stripUrlCredentials('Read https://admin:2024#Secret1@ and user@example.com now'))
            .toBe('Read https://example.com now');
    });

    it('removes prose up to an at sign that ends a quoted statement', () => {
        // The at sign in the email address becomes the separator, so the
        // closing quote and the words between the URL and the at sign are
        // removed with the password candidate.
        expect(stripUrlCredentials("Failed to request 'https://a:1#b' for admin@example.org"))
            .toBe("Failed to request 'https://example.org");
    });

    it.each([
        'https://example.org:8080#contact@example.org',
        'https://example.org:8080?x@y',
        'https://[::1]:8080#contact@example.org',
        // The tail check keeps an at sign that ends the value unchanged: the
        // text after it does not look like a host and the rest of a URL.
        'https://a:1#b@',
        'https://fileserver:8080#x@',
        // A dotted username cannot be told from a dotted host with a port, so
        // this value stays unchanged.
        'https://john.doe:2024#pw@example.org/f.txt',
        // An IPv6 literal has a colon inside the brackets, so the username
        // part of the digit-first pattern ends there and cannot match.
        'https://[::1]:2024#Secret1@example.org/f.txt',
        // A path after the port tells a digit-first password from a valid URL,
        // because the port and the query or fragment no longer follow the URL
        // prefix directly.
        'https://myhost:8080/path?email=user@example.com',
        'https://myhost:8080/path#contact@example.org',
    ])('keeps a valid url with a port and an at sign in the query or fragment: %s', (url) => {
        expect(stripUrlCredentials(url)).toBe(url);
    });
});

describe('stripUrlCredentials with isSchemaless', () => {
    it('keeps a scheme-less value unchanged by default', () => {
        const value = 'sub/user:pass@example.org/filter.txt';

        expect(stripUrlCredentials(value)).toBe(value);
    });

    it.each([
        {
            name: 'a scheme-less userinfo',
            value: 'user:pass@example.org/filter.txt',
            expected: 'example.org/filter.txt',
        },
        {
            name: 'a whole scheme-less userinfo',
            value: 'user:pass@',
            expected: '',
        },
        {
            name: 'a scheme-less username that contains an at sign',
            value: 'email@example.com:secret@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'a scheme-less path with an at sign before the password separator',
            value: 'filters/user@example.com:pass@2x.png',
            expected: 'filters/2x.png',
        },
        {
            name: 'a digit-first password',
            value: 'admin:2024#Secret1@example.org/filter.txt',
            expected: 'example.org/filter.txt',
        },
        {
            name: 'a digit-first password and a username that contains an at sign',
            value: 'email@example.com:2024#Secret1@example.org/filter.txt',
            expected: 'example.org/filter.txt',
        },
        {
            name: 'a host-like username and a digit-first password',
            value: 'first.last:2024#Secret1@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'a host-like username and a digit-first password after a query mark',
            value: 'first.last:2024?Secret1@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'an at sign in the query after an ordinary userinfo',
            value: 'user:pass@example.org?x=a:b@c',
            expected: 'example.org?x=a:b@c',
        },
        {
            name: 'an at sign in the query after a username that contains an at sign',
            value: 'email@example.com:secret@host?x=a:b@c',
            expected: 'host?x=a:b@c',
        },
        {
            name: 'a password with a space and a username that contains an at sign',
            value: 'email@example.com:S3 cretPwd@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'a digit-first password with a slash',
            value: 'admin:2024#Se/cret@example.org/filter.txt',
            expected: 'example.org/filter.txt',
        },
        {
            name: 'a digit-first password without a username',
            value: ':2024#Se/cret@example.org',
            expected: 'example.org',
        },
        {
            name: 'a relative path prefix',
            value: './user:pass@example.org/filter.txt',
            expected: './example.org/filter.txt',
        },
        {
            name: 'an absolute path prefix',
            value: '/user:pass@example.org/filter.txt',
            expected: '/example.org/filter.txt',
        },
        {
            name: 'a path prefix',
            value: 'sub/user:pass@example.org/f.txt',
            expected: 'sub/example.org/f.txt',
        },
        {
            name: 'a path prefix and a digit-first password with a slash',
            value: 'sub/admin:2024#Se/cret@example.org/f.txt',
            expected: 'sub/example.org/f.txt',
        },
        {
            name: 'a windows path prefix and a digit-first password with a slash',
            value: 'C:\\filters\\admin:2024#Se/cret@example.org\\f.txt',
            expected: 'C:\\filters\\example.org\\f.txt',
        },
        {
            name: 'a one-letter username',
            value: 'u:pass@example.org/missing.txt',
            expected: 'example.org/missing.txt',
        },
        {
            name: 'a password with a raw hash sign',
            value: 'user:pa#ss@example.org/filter.txt',
            expected: 'example.org/filter.txt',
        },
        {
            name: 'a password with a raw question mark after a path prefix',
            value: 'sub/user:pa?ss@example.org/x.txt',
            expected: 'sub/example.org/x.txt',
        },
        {
            name: 'a one-letter username after a drive-like prefix',
            value: 'C:user:pass@example.org/f.txt',
            expected: 'example.org/f.txt',
        },
        {
            name: 'a drive-relative path with an at sign',
            value: 'C:file@2x.txt',
            expected: '2x.txt',
        },
        {
            name: 'a leading backslash and a userinfo',
            value: '\\user:pass@example.org/f.txt',
            expected: '\\example.org/f.txt',
        },
        {
            name: 'a quoted scheme-less userinfo',
            value: 'Failed to resolve the include directive \'!#include "user:pass@example.org/x.txt"\'',
            expected: 'Failed to resolve the include directive \'!#include "example.org/x.txt"\'',
        },
        {
            name: 'a scheme-less password with a space',
            value: '! Redirect: adg-user:pa ss@example.org/next.txt',
            expected: '! Redirect: example.org/next.txt',
        },
        {
            name: 'a scheme-less password with two spaces',
            value: '! Redirect: adg-user:pa  ss@example.org/next.txt',
            expected: '! Redirect: example.org/next.txt',
        },
        {
            name: 'a scheme-less password that contains a passphrase',
            value: '! Redirect: adg-user:pa ss ww@example.org/next.txt',
            expected: '! Redirect: example.org/next.txt',
        },
        {
            name: 'a scheme-less password with a space after a path prefix',
            value: '! Redirect: sub/adg-user:pa ss@example.org/next.txt',
            expected: '! Redirect: sub/example.org/next.txt',
        },
        {
            name: 'a scheme-less password with two spaces after a path prefix',
            value: '! Redirect: sub/adg-user:pa  ss@example.org/next.txt',
            expected: '! Redirect: sub/example.org/next.txt',
        },
        {
            name: 'a digit-first password in a quoted local path',
            value: "ENOENT: no such file or directory, open '/filters/admin:2024#Se/cret@example.org/x.txt'",
            expected: "ENOENT: no such file or directory, open '/filters/example.org/x.txt'",
        },
        {
            // A rule is not a download source. The scheme-less mode cannot
            // tell its syntax from userinfo, so the library does not pass a
            // rule line to it. The row pins the documented trade-off.
            name: 'a rule token with a colon and an at sign',
            value: '||example.com^$replace=/foo:bar@baz/',
            expected: '||example.com^$replace=/baz/',
        },
        {
            name: 'a rule token with a colon and an at sign and no regex',
            value: '||a:b@c/d',
            expected: 'c/d',
        },
    ])('removes $name when isSchemaless is true', ({ value, expected }) => {
        expect(stripUrlCredentials(value, true)).toBe(expected);
    });

    it('removes a scheme-less password from a multi-line local path error', () => {
        const text = [
            "Failed to resolve the include directive '!#include adg-user:pass@example.org/missing.txt'",
            "URL: '/filters'",
            "\tENOENT: no such file or directory, open '/filters/adg-user:pass@example.org/missing.txt'",
        ].join('\n');

        expect(stripUrlCredentials(text, true)).toBe([
            "Failed to resolve the include directive '!#include example.org/missing.txt'",
            "URL: '/filters'",
            "\tENOENT: no such file or directory, open '/filters/example.org/missing.txt'",
        ].join('\n'));
    });

    it.each([
        {
            name: 'a local path with an at sign',
            value: 'filters/user@example.txt',
        },
        {
            name: 'a windows path with an at sign',
            value: 'C:\\filters\\user@example.txt',
        },
        {
            name: 'a windows path with a forward slash and an at sign',
            value: 'C:/filters/user@example.txt',
        },
        {
            name: 'a colon in prose before an email address',
            value: 'Error: something happened at user@example.org',
        },
        {
            // The text pass cannot tell a password that starts with a space
            // from an ordinary sentence, so only a known download source uses
            // the leading-space pass. See the stripKnownUrlCredentials tests.
            name: 'a colon in prose before an email address with a path',
            value: 'Error: contact admin@example.org/list.txt',
        },
        {
            // A username that contains an at sign does not change the rule: a
            // password that starts with a space stays ambiguous with prose.
            name: 'a colon and a space after a username that contains an at sign',
            value: 'email@example.com: S3cretPwd@host/inc.txt',
        },
        {
            // A password with a raw separator has no property that tells it
            // apart from a path segment, so only the `#` or `?` form of a
            // malformed password is redacted.
            name: 'a scheme-less password with a raw slash',
            value: 'sub/user:pa/ss@example.org/x.txt',
        },
        {
            name: 'a scheme-less password with a raw backslash',
            value: 'user:pa\\ss@example.org/x.txt',
        },
        {
            name: 'a url with a scheme and a colon in the path',
            value: 'https://example.org/2024:12@v/f.txt',
        },
        {
            name: 'a url with a scheme and a colon in the query',
            value: 'https://example.org/filter.txt?email=user:pass@example.com',
        },
        {
            name: 'a protocol-relative query with a path separator',
            value: '//origin.example/list?x/a@b:second@example.net',
        },
        {
            name: 'a scheme-less query with a path separator',
            value: 'sub/list?x/a@b:second@example.net',
        },
        {
            name: 'a valid url with a path after a single-label host and a port',
            value: 'https://myhost:8080/path?email=user@example.com',
        },
        {
            name: 'a path at sign with a colon and an at sign in the query',
            value: 'file@2x.txt?u=a:b@c',
        },
        {
            name: 'a path at sign with a colon and an at sign in the fragment',
            value: 'file@2x.txt#a:b@c',
        },
        {
            name: 'a rule without credentials',
            value: '||example.org^',
        },
        {
            name: 'a scriptlet rule with an at sign',
            value: 'example.org#%#//scriptlet(set-local-storage-item, @foo/bar)',
        },
    ])('keeps $name unchanged when isSchemaless is true', ({ value }) => {
        expect(stripUrlCredentials(value, true)).toBe(value);
    });
});

const REDACT_CASES = [
    {
        name: 'an include directive',
        text: '!#include https://user:password@example.org/filter.txt',
        expected: '!#include https://example.org/filter.txt',
    },
    {
        name: 'an indented protocol-relative url',
        text: '\t//user:password@example.org/filter.txt',
        expected: '\t//example.org/filter.txt',
    },
    {
        name: 'several urls',
        text: 'https://user:password@example.org/a.txt https://user2:password2@example.org/b.txt',
        expected: 'https://example.org/a.txt https://example.org/b.txt',
    },
    {
        name: 'a url without userinfo',
        text: 'https://example.org/filter.txt',
        expected: 'https://example.org/filter.txt',
    },
    {
        name: 'an at sign in the path',
        text: 'https://example.org/user@example.org/filter.txt',
        expected: 'https://example.org/user@example.org/filter.txt',
    },
    {
        name: 'a url with one slash after the scheme',
        text: '!include https:/user:password@example.org/filter.txt',
        expected: '!include https:/example.org/filter.txt',
    },
    {
        name: 'a url without slashes after the scheme',
        text: '!include https:user:password@example.org/filter.txt',
        expected: '!include https:example.org/filter.txt',
    },
    {
        name: 'a url with backslashes after the scheme',
        text: '!include https:\\user:password@example.org\\filter.txt',
        expected: '!include https:\\example.org\\filter.txt',
    },
    {
        name: 'a url with three slashes after the scheme',
        text: '!include https:///user:password@example.org/filter.txt',
        expected: '!include https:///example.org/filter.txt',
    },
    {
        name: 'an ftp url without slashes',
        text: '!include ftp:user:password@example.org/filter.txt',
        expected: '!include ftp:example.org/filter.txt',
    },
    {
        name: 'a ws url without slashes',
        text: 'Failed: ws:user:password@example.org',
        expected: 'Failed: ws:example.org',
    },
    {
        name: 'a wss url without slashes',
        text: 'Failed: wss:user:password@example.org',
        expected: 'Failed: wss:example.org',
    },
    {
        name: 'a file url without slashes',
        text: 'Failed: file:user:password@host',
        expected: 'Failed: file:user:password@host',
    },
    {
        name: 'a data url without slashes',
        text: 'Failed: data:text/plain,x@y',
        expected: 'Failed: data:text/plain,x@y',
    },
    {
        name: 'an ftps url without slashes',
        text: 'Failed: ftps:user:password@example.org',
        expected: 'Failed: ftps:user:password@example.org',
    },
    {
        name: 'a question mark in the password',
        text: '!include https://user:pa?ss@example.org/filter.txt',
        expected: '!include https://example.org/filter.txt',
    },
    {
        name: 'a hash in the password',
        text: '!include https://user:pa#ss@example.org/filter.txt',
        expected: '!include https://example.org/filter.txt',
    },
    {
        name: 'a space in the password',
        text: '!include https://user:pa ss@example.org/filter.txt',
        expected: '!include https://example.org/filter.txt',
    },
    {
        name: 'an at sign and a space in the password',
        text: '!include https://user:pa@ss word@example.org/filter.txt',
        expected: '!include https://example.org/filter.txt',
    },
    {
        name: 'an at sign in a query without credentials',
        text: 'https://example.org?email=user@example.org',
        expected: 'https://example.org?email=user@example.org',
    },
    {
        name: 'a port and an at sign in a query',
        text: "Failed to request url 'https://example.org:8443?token=user@example.org'",
        expected: "Failed to request url 'https://example.org:8443?token=user@example.org'",
    },
    {
        name: 'an ipv6 authority and an at sign in a query',
        text: 'https://[::1]:8080?x@y',
        expected: 'https://[::1]:8080?x@y',
    },
    {
        name: 'credentials and an at sign in a query without a path',
        text: "Failed to request url 'https://user:password@example.org?email=user@example.com'",
        expected: "Failed to request url 'https://example.org?email=user@example.com'",
    },
    {
        name: 'credentials and an at sign in a fragment without a path',
        text: "Failed to request url 'https://user:password@example.org#user@example.com'",
        expected: "Failed to request url 'https://example.org#user@example.com'",
    },
    {
        name: 'a username and an at sign in a query without a path',
        text: "Failed to request url 'https://user@example.org?email=user2@example.com'",
        expected: "Failed to request url 'https://example.org?email=user2@example.com'",
    },
    {
        name: 'an at sign in the password and in the query',
        text: "Failed to request url 'https://user:p@ss@example.org?x=@y'",
        expected: "Failed to request url 'https://example.org?x=@y'",
    },
    {
        name: 'a protocol-relative port and an at sign in a query',
        text: 'see //example.org:8080?x@y',
        expected: 'see //example.org:8080?x@y',
    },
    {
        name: 'a protocol-relative port and an at sign in a fragment',
        text: 'see //example.org:8080#x@y',
        expected: 'see //example.org:8080#x@y',
    },
    {
        // A port before the whitespace is indistinguishable from the first
        // word of a numeric password, so the text is redacted to prevent a
        // leak. The host in the redacted text can be wrong, but it is safe.
        name: 'prose after a url with a port',
        text: 'See https://example.org:8080 and user@example.org',
        expected: 'See https://example.org',
    },
    {
        name: 'a password that starts with a number and contains a space',
        text: '! Source: https://user:123 secret@example.org/list.txt',
        expected: '! Source: https://example.org/list.txt',
    },
    {
        // `new URL()` hides a port that is the default port of the scheme, so
        // the candidate `https://user:443` has no port. It is still
        // indistinguishable from the first word of a password.
        name: 'a default https port at the start of a password',
        text: '! Source: https://user:443 secret@example.org/list.txt',
        expected: '! Source: https://example.org/list.txt',
    },
    {
        name: 'a default http port at the start of a password',
        text: '! Source: http://user:80 secret@example.org/list.txt',
        expected: '! Source: http://example.org/list.txt',
    },
    {
        name: 'a protocol-relative default port at the start of a password',
        text: '! Source: //user:443 secret@example.org/list.txt',
        expected: '! Source: //example.org/list.txt',
    },
    {
        name: 'a hash at the start of the password',
        text: "Failed to request url 'https://admin:#Secret1@example.org/list.txt'",
        expected: "Failed to request url 'https://example.org/list.txt'",
    },
    {
        name: 'a question mark at the start of the password',
        text: "Failed to request url 'https://admin:?Secret1@example.org/list.txt'",
        expected: "Failed to request url 'https://example.org/list.txt'",
    },
    {
        name: 'a protocol-relative hash at the start of the password',
        text: 'see //admin:#Secret1@example.org/list.txt',
        expected: 'see //example.org/list.txt',
    },
    {
        name: 'a hash at the start of the password and a single-label host',
        text: "Failed to request url 'https://admin:#Secret1@localhost/list.txt'",
        expected: "Failed to request url 'https://localhost/list.txt'",
    },
    {
        name: 'a question mark at the start of the password and a single-label host',
        text: "Failed to request url 'https://admin:?Secret1@localhost/list.txt'",
        expected: "Failed to request url 'https://localhost/list.txt'",
    },
    {
        name: 'a hash at the start of the password and a single-label host with a path',
        text: "Failed to request url 'http://user:#pw@fileserver/list.txt'",
        expected: "Failed to request url 'http://fileserver/list.txt'",
    },
    {
        name: 'a hash at the start of the password and a single-label host with a query',
        text: "Failed to request url 'http://user:#Secret1@fileserver?format=adblock'",
        expected: "Failed to request url 'http://fileserver?format=adblock'",
    },
    {
        name: 'a question mark at the start of the password and a single-label host with a query',
        text: "Failed to request url 'http://user:?Secret1@fileserver?format=adblock'",
        expected: "Failed to request url 'http://fileserver?format=adblock'",
    },
    {
        name: 'a hash at the start of the password and a single-label host at the end of the value',
        text: "Failed to request url 'http://user:#Secret1@fileserver'",
        expected: "Failed to request url 'http://fileserver'",
    },
    {
        name: 'a hash at the start of the password and a single-label host with a fragment',
        text: "Failed to request url 'http://user:#Secret1@fileserver#section'",
        expected: "Failed to request url 'http://fileserver#section'",
    },
    {
        // A valid URL with credentials followed by prose is indistinguishable
        // from a malformed password that contains a space and an at sign, so
        // the whole match is redacted to avoid leaking the password fragment.
        name: 'a valid url with credentials followed by prose with an at sign',
        text: 'see https://user:pass@example.org and admin@example.org',
        expected: 'see https://example.org',
    },
    {
        name: 'a non-http scheme without slashes',
        text: 'mailto:someone@example.com',
        expected: 'mailto:someone@example.com',
    },
    {
        name: 'a colon after a url without credentials',
        text: 'See https://example.org: the user:pass@example.org',
        expected: 'See https://example.org: the user:pass@example.org',
    },
    {
        name: 'text without urls',
        text: '||example.org^',
        expected: '||example.org^',
    },
];

describe('startsWithUserinfo', () => {
    it.each([
        {
            name: 'a username that contains an at sign',
            value: 'email@example.com:secret@host/inc.txt',
            expected: true,
        },
        {
            name: 'an at sign in the username before the password separator',
            value: 'report@example.org:notes@2x.txt',
            expected: true,
        },
        {
            name: 'a regular userinfo',
            value: 'user:pass@example.org/filter.txt',
            expected: true,
        },
        {
            name: 'a local path with an at sign',
            value: 'filters/user@example.txt',
            expected: false,
        },
        {
            name: 'a local path with a colon after the at sign',
            value: 'user@example.com:file.txt',
            expected: false,
        },
        {
            name: 'a colon and an at sign in the query after a path at sign',
            value: 'file@2x.txt?u=a:b@c',
            expected: false,
        },
        {
            name: 'a colon and an at sign in the fragment after a path at sign',
            value: 'file@2x.txt#a:b@c',
            expected: false,
        },
        {
            name: 'a malformed password whose fragment follows the colon',
            value: 'admin:2024#Secret1@example.org/filter.txt',
            expected: true,
        },
        {
            name: 'a malformed password and a username that contains an at sign',
            value: 'email@example.com:2024#Secret1@example.org/filter.txt',
            expected: true,
        },
        {
            name: 'a username that looks like a host with a port and a digit-first password',
            value: 'first.last:2024#Secret1@host/inc.txt',
            expected: true,
        },
        {
            name: 'a value without an at sign',
            value: 'user:pass',
            expected: false,
        },
    ])('returns $expected for $name', ({ value, expected }) => {
        expect(startsWithUserinfo(value)).toBe(expected);
    });
});

describe('stripKnownUrlCredentials', () => {
    it.each([
        {
            name: 'a url with credentials in the authority',
            value: 'https://user:pass@example.org/dir/filter.txt',
            expected: 'https://example.org/dir/filter.txt',
        },
        {
            name: 'a url with a userinfo in the path',
            value: 'https://origin.example/dir/sub/user:pass@example.org/missing.txt',
            expected: 'https://origin.example/dir/sub/example.org/missing.txt',
        },
        {
            name: 'a url with a userinfo in the authority and in the path',
            value: 'http://user:pass@origin.example/dir/adg:secret@example.net/missing.txt',
            expected: 'http://origin.example/dir/example.net/missing.txt',
        },
        {
            name: 'a scheme-less password that starts with a space',
            value: 'adg-user: pa ss@example.org/list.txt',
            expected: 'example.org/list.txt',
        },
        {
            name: 'a scheme-less password that starts with a space after a path prefix',
            value: 'sub/adg-user: pa ss@example.org/list.txt',
            expected: 'sub/example.org/list.txt',
        },
        {
            name: 'a windows path with a password that starts with a space',
            value: 'C:\\filters\\adg-user: pa ss@example.org\\list.txt',
            expected: 'C:\\filters\\example.org\\list.txt',
        },
        {
            name: 'a protocol-relative url with a userinfo in the path',
            value: '//origin.example/dir/sub/user:pass@example.org/missing.txt',
            expected: '//origin.example/dir/sub/example.org/missing.txt',
        },
        {
            name: 'a scheme-less path',
            value: 'sub/user:pass@example.org/missing.txt',
            expected: 'sub/example.org/missing.txt',
        },
        {
            name: 'an absolute windows path',
            value: 'C:\\filters\\user:pass@example.org\\missing.txt',
            expected: 'C:\\filters\\example.org\\missing.txt',
        },
        {
            name: 'a scheme-less username that contains an at sign',
            value: 'email@example.com:secret@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'a scheme-less username that contains an at sign and a password with a space',
            value: 'email@example.com:S3 cretPwd@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'a scheme-less username that contains an at sign and a password that starts with a space',
            value: 'email@example.com: S3cretPwd@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'a scheme-less username that contains an at sign and a digit-first password',
            value: 'email@example.com:2024#Secret1@example.org/filter.txt',
            expected: 'example.org/filter.txt',
        },
        {
            name: 'a host-like username and a digit-first password',
            value: 'first.last:2024#Secret1@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'a host-like username and a digit-first password after a query mark',
            value: 'first.last:2024?Secret1@host/inc.txt',
            expected: 'host/inc.txt',
        },
        {
            name: 'an at sign in the query after a username that contains an at sign',
            value: 'email@example.com:secret@host?x=a:b@c',
            expected: 'host?x=a:b@c',
        },
        {
            name: 'a path segment with an at sign before the password separator',
            value: 'filters/user@example.com:pass@2x.png',
            expected: 'filters/2x.png',
        },
        {
            name: 'a url with a one-letter username',
            value: 'u:pass@example.org/missing.txt',
            expected: 'example.org/missing.txt',
        },
        {
            name: 'a path segment whose username contains an at sign',
            value: 'https://origin.example/dir/user@name:pass@example.net/missing.txt',
            expected: 'https://origin.example/dir/example.net/missing.txt',
        },
        {
            name: 'a scheme with one slash and credentials in the path',
            value: 'https:/origin.example/dir/user:pass@example.org/missing.txt',
            expected: 'https:/origin.example/dir/example.org/missing.txt',
        },
        {
            name: 'a scheme with one slash and credentials in the authority',
            value: 'https:/user:pass@example.org/filter.txt',
            expected: 'https:/example.org/filter.txt',
        },
        {
            name: 'a scheme with backslashes and credentials in the path',
            value: 'https:\\origin.example\\dir\\user:pass@example.org\\missing.txt',
            expected: 'https:\\origin.example\\dir\\example.org\\missing.txt',
        },
        {
            name: 'a scheme with backslashes and credentials in the authority',
            value: 'https:\\user:pass@example.org\\filter.txt',
            expected: 'https:\\example.org\\filter.txt',
        },
        {
            name: 'leading whitespace',
            value: '  https://user:pass@example.org/filter.txt',
            expected: '  https://example.org/filter.txt',
        },
        {
            name: 'a leading tab',
            value: '\thttps://user:pass@example.org/filter.txt',
            expected: '\thttps://example.org/filter.txt',
        },
        {
            name: 'leading whitespace before a path userinfo',
            value: '  https://origin.example/dir/user:pass@example.net/x.txt',
            expected: '  https://origin.example/dir/example.net/x.txt',
        },
        {
            name: 'a leading tab before a path userinfo',
            value: '\thttps:/origin.example/dir/user:pass@example.net/x.txt',
            expected: '\thttps:/origin.example/dir/example.net/x.txt',
        },
        {
            name: 'a leading newline before a path userinfo',
            value: '\nhttps://origin.example/dir/user:pass@example.net/x.txt',
            expected: '\nhttps://origin.example/dir/example.net/x.txt',
        },
        {
            name: 'leading whitespace before a backslash path userinfo',
            value: '  https:\\origin.example\\dir\\user:pass@example.net\\x.txt',
            expected: '  https:\\origin.example\\dir\\example.net\\x.txt',
        },
        {
            name: 'leading whitespace before a path userinfo and a query',
            value: '  https://origin.example/dir/user:pass@example.net/x.txt?q=1#f',
            expected: '  https://origin.example/dir/example.net/x.txt?q=1#f',
        },
        {
            name: 'multiple credentials in one path',
            value: 'https://origin.example/dir/user:pass@example.org/sub/user2:pass2@example.net/x.txt',
            expected: 'https://origin.example/dir/example.org/sub/example.net/x.txt',
        },
        {
            name: 'multiple credentials in a scheme-less path',
            value: 'sub/user:pass@example.org/dir/user2:pass2@example.net/x.txt',
            expected: 'sub/example.org/dir/example.net/x.txt',
        },
        {
            name: 'a backslash path segment with a userinfo',
            value: 'https://origin.example/dir\\sub\\user:pass@example.org\\missing.txt',
            expected: 'https://origin.example/dir\\sub\\example.org\\missing.txt',
        },
        {
            name: 'a scheme-less path segment whose username contains an at sign',
            value: 'sub/user@name:pass@example.org/missing.txt',
            expected: 'sub/example.org/missing.txt',
        },
        {
            name: 'a scheme-less password with a raw hash sign',
            value: 'user:pa#ss@example.org/filter.txt',
            expected: 'example.org/filter.txt',
        },
        {
            name: 'a scheme-less password with a raw question mark',
            value: 'sub/user:pa?ss@example.org/x.txt',
            expected: 'sub/example.org/x.txt',
        },
        {
            name: 'a scheme-less password that starts with a space and a raw hash sign',
            value: 'user: pa#ss@example.org/filter.txt',
            expected: 'example.org/filter.txt',
        },
        {
            name: 'a scheme-less password that starts with a space and a raw question mark',
            value: 'sub/user: pa?ss@example.org/x.txt',
            expected: 'sub/example.org/x.txt',
        },
        {
            name: 'a scheme-less password that starts with a space before a query',
            value: 'adg-user: pa ss@example.org/list.txt?q=1#f',
            expected: 'example.org/list.txt?q=1#f',
        },
    ])('redacts $name', ({ value, expected }) => {
        expect(stripKnownUrlCredentials(value)).toBe(expected);
    });

    it.each([
        {
            name: 'a url without a userinfo',
            value: 'https://example.org/dir/filter.txt',
        },
        {
            name: 'a url with an at sign but no password separator',
            value: 'https://example.org/dir/user@file.txt',
        },
        {
            name: 'a local path with an at sign and no userinfo colon',
            value: 'filters/user@example.txt',
        },
        {
            name: 'a url with a password-looking value in the query',
            value: 'https://example.org/?q=user:pass@',
        },
        {
            name: 'a local path with an at sign and a userinfo shape in the query',
            value: 'filters/file@2x.txt?u=a:b@c',
        },
        {
            name: 'a local path with an at sign and a userinfo shape in the fragment',
            value: 'filters/file@2x.txt#a:b@c',
        },
        {
            name: 'a path at sign followed by a query userinfo',
            value: 'sub/user@file.txt?x=user:pass@example.net',
        },
        {
            name: 'a query with a path separator after a userinfo-shaped segment',
            value: '//origin.example/list?x/a@b:second@example.net',
        },
        {
            name: 'a leading-space password-looking value in a query',
            value: 'https://example.org/x.txt?q=user: pa ss@example.org',
        },
        {
            name: 'a leading-space password-looking value in a query after a path separator',
            value: 'https://example.org/x.txt?q=/user: pa ss@example.org',
        },
        {
            name: 'a leading-space password-looking value in a fragment',
            value: 'https://example.org/x.txt#user: pa ss@example.org',
        },
        {
            name: 'a url with leading whitespace and no userinfo',
            value: '  https://example.org/dir/filter.txt',
        },
    ])('keeps $name unchanged', ({ value }) => {
        expect(stripKnownUrlCredentials(value)).toBe(value);
    });

    it('redacts a 20000-segment path in linear time', () => {
        const segments = 'a/'.repeat(20000);
        const value = `https://origin.example/${segments}user:pass@example.org`;
        const expected = `https://origin.example/${segments}example.org`;

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // The old quadratic scan took seconds on this value. The generous bound
        // catches a regression without failing on a slow CI runner.
        expect(result).toBe(expected);
        expect(elapsed).toBeLessThan(1000);
    }, 10000);

    it('keeps a 20000-segment digit-first-looking path unchanged in linear time', () => {
        const segments = 'a:1?/'.repeat(20000);
        // The first `?` starts the query of the absolute URL, so the at sign
        // there is outside the path and the value stays unchanged by design.
        const value = `https://origin.example/${segments}user:pass@example.org`;
        // The scheme-less form exercises the suffix scan: the only at sign is
        // at the end, so no digit-first candidate can be accepted.
        const schemeLessValue = `${segments}@`;
        // A second scheme-less form puts an at sign in every segment. Each
        // segment starts a userinfo that ends at its at sign, so the scan
        // removes the userinfo and keeps the segment separator.
        const segmentsWithAtSign = 'a:1?@/'.repeat(20000);

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const schemeLessResult = stripKnownUrlCredentials(schemeLessValue);
        const resultWithAtSign = stripKnownUrlCredentials(segmentsWithAtSign);
        const elapsed = performance.now() - startedAt;

        // The old scan rescanned the suffix for every digit-first-looking
        // segment. The generous bound catches a regression without failing on
        // a slow CI runner.
        expect(result).toBe(value);
        expect(schemeLessResult).toBe(schemeLessValue);
        expect(resultWithAtSign).toBe('/'.repeat(20000));
        expect(elapsed).toBeLessThan(1000);
    }, 10000);

    it('keeps a 20000-segment at-sign path unchanged in linear time', () => {
        const segments = 'a@b/'.repeat(20000);
        const value = `https://origin.example/${segments}x.txt`;

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // A segment with an at sign but no colon cannot start a userinfo. The
        // scan must not rescan the suffix for every at sign.
        expect(result).toBe(value);
        expect(elapsed).toBeLessThan(1000);
    }, 10000);

    it('redacts a 20000-segment path with many credentials in linear time', () => {
        const segments = 'user:pass@example.org/'.repeat(20000);
        const value = `https://origin.example/${segments}x.txt`;
        const expected = `https://origin.example/${'example.org/'.repeat(20000)}x.txt`;

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // A host tail scan that walks the rest of the path for every
        // credential is quadratic. The generous bound catches a regression.
        expect(result).toBe(expected);
        expect(elapsed).toBeLessThan(1000);
    }, 10000);

    it('redacts a 20000-segment digit-first-at path in linear time', () => {
        const value = 'a:1?@/'.repeat(20000);

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // Every segment starts a userinfo that ends at its at sign, so the
        // scan removes each userinfo and keeps the segment separator. The scan
        // must not parse the suffix for every segment.
        expect(result).toBe('/'.repeat(20000));
        expect(elapsed).toBeLessThan(1000);
    }, 10000);

    it('keeps a 20000-segment query-userinfo path unchanged in linear time', () => {
        const value = `${'x?q=user:pass@/'.repeat(20000)}@z:1`;

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // The userinfo-shaped value is in the query, so the path part has no
        // userinfo. The scan must not parse the suffix for every segment.
        expect(result).toBe(value);
        expect(elapsed).toBeLessThan(1000);
    }, 10000);

    it('redacts a long value with many at signs in linear time', () => {
        const value = 'user:pass@'.repeat(20000);

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // The value has a scheme-like prefix at every repetition and no
        // terminator, so a scan of the rest of the value for every match is
        // quadratic. The output is empty: the scheme-less path pass removes
        // the userinfo up to and including the last at sign.
        expect(result).toBe('');
        expect(elapsed).toBeLessThan(5000);
    }, 30000);

    it('redacts a long absolute source with many at signs in linear time', () => {
        const value = `https://origin.example/${'user:pass@'.repeat(20000)}`;

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // The scheme-less path pass removes the userinfo up to and including
        // the last at sign and keeps the origin.
        expect(result).toBe('https://origin.example/');
        expect(elapsed).toBeLessThan(5000);
    }, 30000);

    it('keeps a long scheme-less repeat unchanged in the default mode in linear time', () => {
        const value = 'user:pass@'.repeat(20000);

        const startedAt = performance.now();
        const result = stripUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // `user:` is a non-special scheme without slashes, so its part after
        // the colon is an opaque path. The scan must not read the rest of the
        // value for every scheme-like prefix.
        expect(result).toBe(value);
        expect(elapsed).toBeLessThan(5000);
    }, 30000);

    it('redacts a long scheme-less repeat in the scheme-less mode in linear time', () => {
        const value = 'user:pass@'.repeat(20000);

        const startedAt = performance.now();
        const result = stripUrlCredentials(value, true);
        const elapsed = performance.now() - startedAt;

        expect(result).toBe('');
        expect(elapsed).toBeLessThan(5000);
    }, 30000);

    it('keeps far-at-sign values linear in both modes', () => {
        const makeValue = (count: number): string => `${'user:'.repeat(count)}@x`;
        const measure = (value: string, strip: (text: string) => string): number => {
            let best = Number.POSITIVE_INFINITY;

            for (let run = 0; run < 3; run += 1) {
                const startedAt = performance.now();
                strip(value);
                best = Math.min(best, performance.now() - startedAt);
            }

            return best;
        };

        const small = makeValue(5000);
        const large = makeValue(20000);
        const knownSmall = measure(small, stripKnownUrlCredentials);
        const knownLarge = measure(large, stripKnownUrlCredentials);
        const defaultSmall = measure(small, (value) => stripUrlCredentials(value));
        const defaultLarge = measure(large, (value) => stripUrlCredentials(value));

        // A 4x input must not cost about 16x time. The absolute floor keeps
        // the ratio check stable on a loaded runner.
        expect(knownLarge).toBeLessThan(Math.max(knownSmall * 12, 200));
        expect(defaultLarge).toBeLessThan(Math.max(defaultSmall * 12, 200));
        expect(stripKnownUrlCredentials(large)).toBe('x');
        expect(stripUrlCredentials(large)).toBe(large);
    }, 30000);

    it('keeps a terminator before the far at sign linear', () => {
        const value = `${'user:?'.repeat(20000)}@x`;

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // The `?` comes before the far at sign, so no token can have the
        // malformed form: its colon must come directly before `?` or `#`. The
        // scan must not read the rest of the value for every `user:` prefix.
        expect(result).toBe('x');
        expect(stripUrlCredentials(value)).toBe(value);
        expect(elapsed).toBeLessThan(1000);
    }, 30000);

    it('keeps a repeated special scheme without slashes linear', () => {
        const value = 'ftp:user:pass@'.repeat(4000);

        const startedAt = performance.now();
        const result = stripKnownUrlCredentials(value);
        const elapsed = performance.now() - startedAt;

        // The last at sign ends the value, so the candidate has no host. A
        // special scheme without slashes needs one, so no `ftp:` prefix can
        // have credentials, and the scan must not parse the rest of the value
        // for every prefix.
        expect(result).toBe('');
        expect(stripUrlCredentials(value)).toBe(value);
        expect(elapsed).toBeLessThan(1000);
    }, 30000);

    it('keeps malformed-looking terminator shapes linear', () => {
        const makeFtp = (count: number): string => `${'ftp:?'.repeat(count)}@x`;
        const makeOpaque = (count: number): string => `${'user:a:?'.repeat(count)}@`;
        const makeDotted = (count: number): string => `${'user:a.b:?'.repeat(count)}@example.org`;
        const measure = (value: string): number => {
            let best = Number.POSITIVE_INFINITY;

            for (let run = 0; run < 3; run += 1) {
                const startedAt = performance.now();
                stripKnownUrlCredentials(value);
                best = Math.min(best, performance.now() - startedAt);
            }

            return best;
        };

        const ftpSmall = measure(makeFtp(5000));
        const ftpLarge = measure(makeFtp(20000));
        const opaqueSmall = measure(makeOpaque(5000));
        const opaqueLarge = measure(makeOpaque(20000));
        const dottedSmall = measure(makeDotted(5000));
        const dottedLarge = measure(makeDotted(20000));

        // A 4x input must not cost about 16x time. The absolute floor keeps
        // the ratio check stable on a loaded runner.
        expect(ftpLarge).toBeLessThan(Math.max(ftpSmall * 12, 200));
        expect(opaqueLarge).toBeLessThan(Math.max(opaqueSmall * 12, 200));
        expect(dottedLarge).toBeLessThan(Math.max(dottedSmall * 12, 200));
        expect(stripKnownUrlCredentials(makeFtp(5000))).toBe('x');
        expect(stripKnownUrlCredentials(makeOpaque(5000))).toBe('');
        expect(stripKnownUrlCredentials(makeDotted(5000))).toBe('example.org');
        expect(stripUrlCredentials(makeFtp(5000))).toBe(makeFtp(5000));
        expect(stripUrlCredentials(makeOpaque(5000))).toBe(makeOpaque(5000));
        expect(stripUrlCredentials(makeDotted(5000))).toBe(makeDotted(5000));
    }, 30000);

    it('keeps the HTTP and HTTPS terminator shapes linear', () => {
        const makeHttp = (count: number): string => `${'http:?'.repeat(count)}@x`;
        const makeHttps = (count: number): string => `${'https:a:?'.repeat(count)}@`;
        const makeDigitFirst = (count: number): string => `${'http:a:1?'.repeat(count)}@`;
        const measure = (value: string): number => {
            let best = Number.POSITIVE_INFINITY;

            for (let run = 0; run < 3; run += 1) {
                const startedAt = performance.now();
                stripKnownUrlCredentials(value);
                best = Math.min(best, performance.now() - startedAt);
            }

            return best;
        };

        const httpSmall = measure(makeHttp(5000));
        const httpLarge = measure(makeHttp(20000));
        const httpsSmall = measure(makeHttps(5000));
        const httpsLarge = measure(makeHttps(20000));
        const digitSmall = measure(makeDigitFirst(5000));
        const digitLarge = measure(makeDigitFirst(20000));

        // The guard cannot reject every HTTP or HTTPS scheme without slashes,
        // for example `'http:a:1?@'.repeat(N)`. This test pins the terminator
        // shapes that stay linear.
        // A 4x input must not cost about 16x time. The absolute floor keeps
        // the ratio check stable on a loaded runner.
        expect(httpLarge).toBeLessThan(Math.max(httpSmall * 12, 200));
        expect(httpsLarge).toBeLessThan(Math.max(httpsSmall * 12, 200));
        expect(digitLarge).toBeLessThan(Math.max(digitSmall * 12, 200));
        expect(stripKnownUrlCredentials(makeHttp(5000))).toBe('x');
        expect(stripKnownUrlCredentials(makeHttps(5000))).toBe('');
        expect(stripKnownUrlCredentials(makeDigitFirst(5000))).toBe('');
        expect(stripUrlCredentials(makeHttp(5000))).toBe(makeHttp(5000));
        expect(stripUrlCredentials(makeHttps(5000))).toBe(makeHttps(5000));
        expect(stripUrlCredentials(makeDigitFirst(5000))).toBe(makeDigitFirst(5000));
    }, 30000);
});

describe('credential redaction differential corpus', () => {
    it.each(DIFFERENTIAL_CASES)('matches the recorded output for case %#', (
        input,
        known,
        defaultMode,
        schemaless,
        parsed,
        redactUrl,
        redactError,
    ) => {
        expect(stripKnownUrlCredentials(input)).toBe(known);
        expect(stripUrlCredentials(input)).toBe(defaultMode);
        expect(stripUrlCredentials(input, true)).toBe(schemaless);
        expect(parseUrlCredentials(input)).toEqual(parsed);
        expect(redactUrlCredentials(input)).toBe(redactUrl);
        expect(redactErrorCredentials(input)).toEqual(redactError);
    });
});

describe('redactUrlCredentials', () => {
    it.each(REDACT_CASES)('redacts $name', ({ text, expected }) => {
        expect(redactUrlCredentials(text)).toBe(expected);
    });

    it('returns a long text without an at sign unchanged', () => {
        const text = '/'.repeat(32000);

        expect(redactUrlCredentials(text)).toBe(text);
    });

    it('redacts a long slash run with an at sign quickly', () => {
        const slashes = '/'.repeat(100000);

        expect(redactUrlCredentials(`${slashes}@x`)).toBe(`${slashes}x`);
    });
});

describe('redactErrorCredentials', () => {
    it('redacts a string cause', () => {
        const error = new Error('Request failed', {
            cause: 'https://user:secret@example.org/filter.txt',
        });

        redactErrorCredentials(error);

        expect(error.cause).toBe('https://example.org/filter.txt');
    });

    it('redacts the read-only message of a DOMException', () => {
        const error = new DOMException('https://user:secret@example.org/filter.txt', 'NetworkError');

        const redactedError = redactErrorCredentials(error);

        expect(redactedError).toBe(error);
        expect(error.message).toBe('https://example.org/filter.txt');
        expect(error.name).toBe('NetworkError');
    });

    it('redacts own enumerable string properties', () => {
        const error = Object.assign(new Error('Request failed'), {
            path: '/tmp/https:/user:secret@example.org/filter.txt',
        });

        redactErrorCredentials(error);

        expect(error.path).toBe('/tmp/https:/example.org/filter.txt');
    });

    it('redacts nested errors', () => {
        const nestedError = new Error('https://user:secret@example.org/filter.txt');
        const error = new AggregateError(
            [nestedError, 'https://user:secret@example.org/filter.txt'],
            'Request failed',
        );

        redactErrorCredentials(error);

        expect((error.errors[0] as Error).message).toBe('https://example.org/filter.txt');
        expect(error.errors[1]).toBe('https://example.org/filter.txt');
    });

    it('returns a redacted copy for a frozen error', () => {
        const error = Object.freeze(new Error('https://user:secret@example.org/filter.txt'));

        const redactedError = redactErrorCredentials(error) as Error;

        expect(redactedError).not.toBe(error);
        expect(redactedError.message).toBe('https://example.org/filter.txt');
    });

    it('keeps the cause of a frozen error', () => {
        const cause = new Error('https://user:secret@example.org/filter.txt');
        const error = Object.freeze(new Error(
            'Request failed for https://user:secret@example.org/filter.txt',
            { cause },
        ));

        const redactedError = redactErrorCredentials(error) as Error;

        expect(redactedError).not.toBe(error);
        expect(redactedError.cause).toBe(cause);
        expect((redactedError.cause as Error).message).toBe('https://example.org/filter.txt');
    });

    it('does not fail on a cycle', () => {
        const error = new Error('Request failed');
        error.cause = error;

        expect(redactErrorCredentials(error)).toBe(error);
    });

    it('redacts a known url with a space in the username', () => {
        const url = 'https://user name:secret@example.org/filter.txt';
        const error = new Error(`Failed to fetch ${url}`);

        redactErrorCredentials(error, url);

        expect(error.message).toBe('Failed to fetch https://example.org/filter.txt');
    });

    it('redacts a scheme-less known url', () => {
        const url = 'sub/user:pass@example.org/missing.txt';
        const error = new Error(`Cannot open ${url}`);

        redactErrorCredentials(error, url);

        expect(error.message).toBe('Cannot open sub/example.org/missing.txt');
    });

    it('redacts a scheme-less known url with a raw hash sign in the password', () => {
        const url = 'user:pa#ss@example.org/filter.txt';
        const error = new Error(`Failed to fetch ${url}`);

        redactErrorCredentials(error, url);

        expect(error.message).toBe('Failed to fetch example.org/filter.txt');
    });

    it('redacts a scheme-less known url with a raw question mark in the password', () => {
        const url = 'sub/user:pa?ss@example.org/x.txt';
        const error = new Error(`Failed to fetch ${url}`);

        redactErrorCredentials(error, url);

        expect(error.message).toBe('Failed to fetch sub/example.org/x.txt');
    });

    it('redacts a known url with a userinfo in the path', () => {
        const url = 'https://origin.example/dir/sub/user:pass@example.org/missing.txt';
        const error = new Error(`Response status for url ${url} is invalid: 404`);

        redactErrorCredentials(error, url);

        expect(error.message).toBe(
            'Response status for url https://origin.example/dir/sub/example.org/missing.txt is invalid: 404',
        );
    });

    it('redacts a known url with leading whitespace and a userinfo in the path', () => {
        const url = '  https://origin.example/dir/sub/user:pass@example.org/missing.txt';
        const error = new Error(`Failed to fetch ${url}`);

        redactErrorCredentials(error, url);

        expect(error.message).toBe(
            'Failed to fetch   https://origin.example/dir/sub/example.org/missing.txt',
        );
    });

    it('redacts a known url with a userinfo in the authority and in the path', () => {
        const url = 'http://user:pass@origin.example/dir/adg:secret@example.net/missing.txt';
        const error = new Error(`Response status for url ${url} is invalid: 404`);

        redactErrorCredentials(error, url);

        expect(error.message).toBe(
            'Response status for url http://origin.example/dir/example.net/missing.txt is invalid: 404',
        );
    });

    it('redacts a known url whose password starts with a space', () => {
        const url = 'adg-user: pa ss@example.org/list.txt';
        const error = new Error(`Cannot open ${url}`);

        redactErrorCredentials(error, url);

        expect(error.message).toBe('Cannot open example.org/list.txt');
    });

    it('redacts a known url inside a path', () => {
        const url = '/filters/https:/user:pa"ss-secret@example.org/filter.txt';
        const error = Object.assign(new Error(`Cannot open ${url}`), { path: url });

        redactErrorCredentials(error, url);

        expect(error.message).toBe('Cannot open /filters/https:/example.org/filter.txt');
        expect(error.path).toBe('/filters/https:/example.org/filter.txt');
    });

    it('redacts a known url and its resolved path', () => {
        const url = "https:/user:pa'ss-secret@example.org//list.txt";
        const sanitizedUrl = 'https:/example.org//list.txt';
        const resolvedUrl = "/cwd/https:/user:pa'ss-secret@example.org/list.txt";
        const resolvedSanitizedUrl = '/cwd/https:/example.org/list.txt';
        const error = Object.assign(new Error(`ENOENT: open '${resolvedUrl}'`), {
            path: resolvedUrl,
        });

        redactErrorCredentials(error, [
            [resolvedUrl, resolvedSanitizedUrl],
            [url, sanitizedUrl],
        ]);

        expect(error.message).toBe(`ENOENT: open '${resolvedSanitizedUrl}'`);
        expect(error.path).toBe(resolvedSanitizedUrl);
    });

    it('redacts a known url and its windows resolved path', () => {
        const url = 'https:/user:pa"ss-secret@example.org/filter.txt';
        const sanitizedUrl = 'https:/example.org/filter.txt';
        const resolvedUrl = 'C:\\cwd\\https:\\user:pa"ss-secret@example.org\\filter.txt';
        const resolvedSanitizedUrl = 'C:\\cwd\\https:\\example.org\\filter.txt';
        const error = Object.assign(new Error(`ENOENT: open '${resolvedUrl}'`), {
            path: resolvedUrl,
        });

        redactErrorCredentials(error, [
            [resolvedUrl, resolvedSanitizedUrl],
            [url, sanitizedUrl],
        ]);

        expect(error.message).toBe(`ENOENT: open '${resolvedSanitizedUrl}'`);
        expect(error.path).toBe(resolvedSanitizedUrl);
    });

    it('redacts string properties of a plain object cause', () => {
        const cause = { url: 'https://user:secret@example.org/filter.txt' };
        const error = new Error('Request failed', { cause });

        redactErrorCredentials(error);

        expect(error.cause).toBe(cause);
        expect(cause.url).toBe('https://example.org/filter.txt');
    });

    it('redacts string properties of a plain object in nested errors', () => {
        const nestedError = { message: 'https://user:secret@example.org/filter.txt' };
        const error = new AggregateError([nestedError], 'Request failed');

        redactErrorCredentials(error);

        expect(nestedError.message).toBe('https://example.org/filter.txt');
    });

    it('returns a redacted copy for a frozen plain object cause', () => {
        const cause = Object.freeze({ url: 'https://user:secret@example.org/filter.txt' });
        const error = new Error('Request failed', { cause });

        const redactedError = redactErrorCredentials(error) as Error;

        expect(redactedError.cause).not.toBe(cause);
        expect((redactedError.cause as { url: string }).url)
            .toBe('https://example.org/filter.txt');
    });

    it('redacts strings in a nested plain object cause', () => {
        const cause = { config: { url: 'https://user:secret@example.org/filter.txt' } };
        const error = new Error('Request failed', { cause });

        redactErrorCredentials(error);

        expect(cause.config.url).toBe('https://example.org/filter.txt');
    });

    it('redacts strings in nested objects and arrays of a cause', () => {
        const nestedRequest = { url: 'https://user:secret@example.org/a.txt' };
        const cause = {
            requests: [
                nestedRequest,
                'https://user:secret@example.org/b.txt',
            ],
        };
        const error = new Error('Request failed', { cause });

        redactErrorCredentials(error);

        expect(nestedRequest.url).toBe('https://example.org/a.txt');
        expect(cause.requests[1]).toBe('https://example.org/b.txt');
    });

    it('redacts a nested frozen plain object in a cause', () => {
        const config = Object.freeze({ url: 'https://user:secret@example.org/filter.txt' });
        const cause = { config };
        const error = new Error('Request failed', { cause });

        redactErrorCredentials(error);

        expect(error.cause).toBe(cause);
        expect((cause.config as { url: string }).url).toBe('https://example.org/filter.txt');
    });

    it('returns a redacted copy for a frozen cause with a nested frozen object', () => {
        const config = Object.freeze({ url: 'https://user:secret@example.org/filter.txt' });
        const cause = Object.freeze({ config });
        const error = new Error('Request failed', { cause });

        const redactedError = redactErrorCredentials(error) as Error;

        expect(redactedError.cause).not.toBe(cause);
        expect((redactedError.cause as { config: { url: string } }).config.url)
            .toBe('https://example.org/filter.txt');
    });
});

describe('serializeUrlWithExplicitPort', () => {
    it.each([
        {
            name: 'restores an explicit default port',
            sourceValue: '//example.org:80/filters/main.txt',
            url: 'http://example.org/filters/',
            expected: 'http://example.org:80/filters/',
        },
        {
            name: 'restores an explicit default port after a userinfo component',
            sourceValue: '//user:pass@example.org:80/filters/main.txt',
            url: 'http://user:pass@example.org/filters/',
            expected: 'http://user:pass@example.org:80/filters/',
        },
        {
            name: 'restores an explicit default port after an IPv6 literal',
            sourceValue: '//[::1]:80/filters/main.txt',
            url: 'http://[::1]/filters/',
            expected: 'http://[::1]:80/filters/',
        },
        {
            name: 'keeps a port that the parser did not remove',
            sourceValue: '//example.org:8080/filters/main.txt',
            url: 'http://example.org:8080/filters/',
            expected: 'http://example.org:8080/filters/',
        },
        {
            name: 'keeps a URL without an explicit port unchanged',
            sourceValue: '//example.org/filters/main.txt',
            url: 'http://example.org/filters/',
            expected: 'http://example.org/filters/',
        },
    ])('$name', ({ sourceValue, url, expected }) => {
        expect(serializeUrlWithExplicitPort(new URL(url), sourceValue)).toBe(expected);
    });
});
