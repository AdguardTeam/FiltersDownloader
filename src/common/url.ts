/**
 * Matches an absolute URL: a URL with a scheme, or a protocol-relative URL.
 */
export const ABSOLUTE_URL_REGEXP = /^([a-z]+:\/\/|\/\/)/i;

/**
 * Matches an explicit port at the end of an authority.
 */
const EXPLICIT_PORT_REGEXP = /:(\d+)$/;

/**
 * Extracts the explicitly written port from a protocol-relative URL.
 *
 * The port follows the last colon in the authority, so a colon in an IPv6
 * literal is not a port.
 *
 * @param url Protocol-relative URL.
 *
 * @returns Port digits, or undefined if the value has no explicit port.
 */
const getProtocolRelativePort = (url: string): string | undefined => {
    const authority = /^\/\/[^/?#]*/.exec(url)?.[0];

    if (authority === undefined) {
        return undefined;
    }

    return EXPLICIT_PORT_REGEXP.exec(authority)?.[1];
};

/**
 * Serializes a parsed protocol-relative URL and restores an explicit port that
 * the URL parser dropped.
 *
 * A protocol-relative URL is parsed with a placeholder scheme, and the parser
 * removes a port that is the default for that scheme. For example, `http:`
 * drops an explicit `:80`, but the port of a protocol-relative URL belongs to
 * that URL rather than to the placeholder scheme. The port is inserted after
 * the authority, so a userinfo component and an IPv6 literal stay intact.
 *
 * @param url Parsed URL.
 * @param sourceValue Protocol-relative URL that `url` was parsed from.
 *
 * @returns Serialized URL with the explicit port kept.
 */
export const serializeUrlWithExplicitPort = (url: URL, sourceValue: string): string => {
    const explicitPort = getProtocolRelativePort(sourceValue);

    if (explicitPort === undefined || url.port !== '') {
        return url.href;
    }

    const authorityEnd = url.href.indexOf('/', url.origin.length);
    const insertionIndex = authorityEnd === -1 ? url.href.length : authorityEnd;

    return `${url.href.slice(0, insertionIndex)}:${explicitPort}${url.href.slice(insertionIndex)}`;
};

/**
 * Credentials extracted from the userinfo component of a URL.
 */
export interface UrlCredentials {
    /**
     * Decoded username.
     */
    username: string;

    /**
     * Decoded password. Empty if the URL has no password.
     */
    password: string;
}

/**
 * URL split into the URL without userinfo and the credentials from the
 * userinfo component.
 */
export interface ParsedUrl {
    /**
     * URL without the userinfo component.
     */
    url: string;

    /**
     * Credentials from the userinfo component, or undefined if the URL has no
     * userinfo.
     */
    credentials?: UrlCredentials;
}

/**
 * Matches the scheme or the protocol-relative prefix of a URL. A scheme can
 * have zero or more slashes or backslashes. The scheme needs at least two
 * characters, so a Windows drive letter is not treated as a scheme.
 *
 * The pattern is the single source of the prefix group for this userinfo
 * family, so the fast-path prefix match and the userinfo match cannot drift
 * apart.
 */
const USERINFO_PREFIX_PATTERN = String.raw`((?:[a-z][a-z0-9+.-]+:[/\\]*)|(?:[/\\]{2,}))`;

/**
 * Matches a scheme or a protocol-relative prefix and a userinfo component of a
 * URL. A backslash ends the authority of an HTTP(S) URL, so it also ends the
 * userinfo component.
 */
const USERINFO_PATTERN = String.raw`([^/\\]*)@`;

/**
 * Matches a scheme or a protocol-relative prefix and a userinfo component of a
 * URL that the WHATWG parser accepts. In such a URL the authority ends at the
 * first `/`, `\`, `?` or `#`, so an at sign in the query or fragment is not a
 * userinfo separator.
 */
const VALID_USERINFO_PATTERN = String.raw`([^/\\?#]*)@`;

/**
 * Matches the scheme or the protocol-relative prefix and the userinfo
 * component of a URL.
 *
 * The userinfo component can contain `?`, `#` and spaces, because a password
 * in a malformed URL can contain them. This check is done by
 * {@link isCredentialsMatch}. It tells such a match from an at sign in a path
 * or a query.
 *
 * The function also recognizes malformed URLs with one, zero, or three
 * slashes and URLs with backslashes.
 */
const USERINFO_REGEXP = new RegExp(`^${USERINFO_PREFIX_PATTERN}${USERINFO_PATTERN}`, 'i');

/**
 * Matches the scheme or the protocol-relative prefix and the userinfo
 * component of a URL that the WHATWG parser accepts.
 */
const VALID_USERINFO_REGEXP = new RegExp(
    `^${USERINFO_PREFIX_PATTERN}${VALID_USERINFO_PATTERN}`,
    'i',
);

/**
 * Matches a scheme without slashes, for example `https:`.
 */
const SCHEME_WITHOUT_SLASHES_REGEXP = /^[a-z][a-z0-9+.-]*:$/i;

/**
 * Matches a special URL scheme without slashes, except `file:`. The WHATWG
 * parser gives such a scheme an authority, so a URL with this scheme can
 * contain credentials. `file:` is excluded because its parser path does not
 * read credentials. The pattern is deliberately wider than
 * {@link HTTP_SCHEME_REGEXP}, which covers only the credential form that
 * {@link isCredentialsMatch} accepts.
 */
const SPECIAL_SCHEME_WITHOUT_SLASHES_REGEXP = /^(?:ftp|https?|wss?):$/i;

/**
 * Checks that a scheme has no authority for the WHATWG parser.
 *
 * A non-special scheme without slashes is an opaque URL: its part after the
 * colon is a path, not an authority, so it cannot contain credentials. The
 * check also returns `true` for `file:`, whose parser path does not read
 * credentials.
 *
 * @param prefix Scheme or protocol-relative prefix of a userinfo match.
 *
 * @returns `true` if the prefix is a scheme without slashes that has no
 * authority, including `file:`.
 */
const isOpaqueSchemeWithoutSlashes = (prefix: string): boolean => SCHEME_WITHOUT_SLASHES_REGEXP.test(prefix)
    && !SPECIAL_SCHEME_WITHOUT_SLASHES_REGEXP.test(prefix);

/**
 * Matches an HTTP or HTTPS scheme.
 */
const HTTP_SCHEME_REGEXP = /^https?:$/i;

/**
 * Checks that a scheme has no slashes and is not HTTP or HTTPS.
 *
 * {@link isCredentialsMatch} accepts the credentials form of a scheme without
 * slashes only for HTTP and HTTPS. For every other scheme without slashes,
 * {@link parseUrlCredentialsAt} can accept only the malformed form.
 *
 * @param prefix Scheme or protocol-relative prefix of a userinfo match.
 *
 * @returns `true` if the prefix is a scheme without slashes other than
 * HTTP(S).
 */
const isNonHttpSchemeWithoutSlashes = (prefix: string): boolean => SCHEME_WITHOUT_SLASHES_REGEXP.test(prefix)
    && !HTTP_SCHEME_REGEXP.test(prefix);

/**
 * Matches a character that is not valid in the userinfo component of a valid
 * URL, but can occur in the password of a malformed URL.
 */
const AMBIGUOUS_USERINFO_REGEXP = /[?#\s]/;

/**
 * Matches malformed userinfo where a colon comes directly before `?` or `#`.
 *
 * The WHATWG parser accepts this form as a host with an empty port and a
 * query or a fragment, so the parser cannot detect the credentials. The same
 * form also occurs in a valid URL, for example
 * `http://example.org:?token=a@b`, so the caller must also check that the
 * part before the colon is a username and that the text after the at sign
 * looks like the rest of a URL. See {@link isMalformedUserinfoForm}.
 *
 * A password that starts with digits and then contains `?` or `#`, for
 * example `admin:2024#Secret1`, is not recognized by the parser: it has the
 * same form as a host with a port and a fragment. The redaction of error text
 * recognizes it, because a leak in text is worse than a wrong host. See
 * {@link isDigitFirstMalformedUserinfo}.
 */
const MALFORMED_USERINFO_REGEXP = /^[^:?#\s]*:[?#]/;

/**
 * Matches the text after the at sign of malformed userinfo that starts with a
 * host that looks like the rest of a URL: a name with a dot, a port or an IPv6
 * literal, or the special-use `localhost` name followed by the rest of the
 * URL. The path, query, and fragment that follow the host are not checked.
 *
 * The function is applied to the text after the at sign up to the first
 * whitespace or quote, not to the parse candidate, which ends at the first `/`.
 * This keeps a single-label host with a path, for example
 * `http://admin:#Secret1@localhost/filter.txt`, from being missed.
 *
 * See {@link SINGLE_LABEL_HOST_REGEXP} for the other single-label hosts, for
 * example `http://user:#pw@fileserver/list.txt` and
 * `http://user:#pw@fileserver?format=adblock`.
 */
const MALFORMED_USERINFO_TAIL_REGEXP = /^[^/\\?#:]*[.:]|^localhost(?=[/\\?#])/i;

/**
 * Matches the text after the at sign of malformed userinfo when it starts with
 * a single-label host that is followed by a path, a query, a fragment, or the
 * end of the value, for example `http://user:#pw@fileserver/list.txt` and
 * `http://user:#pw@fileserver?format=adblock`.
 *
 * The host must not contain a dot: a host with a domain is covered by
 * {@link MALFORMED_USERINFO_TAIL_REGEXP}. A label followed by whitespace and
 * more text stays ambiguous with prose, because the text after the at sign is
 * read up to the first whitespace. See {@link isMalformedUserinfoForm}.
 */
const SINGLE_LABEL_HOST_REGEXP = /^[^/\\?#:.]+(?:[/\\?#]|$)/;

/**
 * Checks that the part before the colon of a userinfo component contains a
 * dot. Such a part is a host with an empty port, not a username, for example
 * `example.org:` in `http://example.org:?token=a@b`.
 *
 * @param userinfo Userinfo component.
 *
 * @returns `true` if the part before the colon contains a dot.
 */
const isDottedUserinfoHost = (userinfo: string): boolean => {
    const separatorIndex = userinfo.indexOf(':');

    return separatorIndex !== -1 && userinfo.slice(0, separatorIndex).includes('.');
};

/**
 * Checks that a malformed userinfo match is credentials rather than a valid
 * URL with an empty port and an at sign in the query or fragment.
 *
 * A colon directly before `?` or `#` is the malformed form. The part before
 * the colon must be a username, not a host: a dot in this part means a host
 * with an empty port, for example `http://example.org:?email=user@example.com`.
 *
 * The text after the at sign must look like the rest of a URL: a name with a
 * dot, a port or an IPv6 literal, `localhost`, or a single-label host followed
 * by a path, a query, a fragment, or the end of the value. The last form is
 * ambiguous with an at sign in the query or fragment of a valid URL whose host
 * has no dot, for example `http://localhost:?token=a@b`. A credential leak is
 * worse than a wrong host in a display message, so the ambiguous form is
 * treated as credentials.
 *
 * @param userinfo Userinfo component of the match.
 * @param tail Text after the at sign up to the first whitespace or quote.
 *
 * @returns `true` if the match contains malformed userinfo.
 */
const isMalformedUserinfoForm = (userinfo: string, tail: string): boolean => {
    if (!MALFORMED_USERINFO_REGEXP.test(userinfo) || isDottedUserinfoHost(userinfo)) {
        return false;
    }

    return MALFORMED_USERINFO_TAIL_REGEXP.test(tail)
        || SINGLE_LABEL_HOST_REGEXP.test(tail);
};

/**
 * Matches the userinfo part of a malformed URL where a password starts with
 * digits and then contains `?` or `#`, for example `admin:2024#Secret1`.
 *
 * The part before the colon is a username, so it has no dot. A dotted host
 * with a port and an at sign in the query or fragment, for example
 * `example.org:8080#contact@example.org`, must stay unchanged.
 *
 * A username cannot contain a slash either, so the class excludes `/` and
 * `\`. Without the exclusion, the scheme prefix of
 * {@link DIGIT_FIRST_URL_REGEXP} gives back one of its slashes when the
 * username is empty, and the redaction prints a URL with one slash too few.
 *
 * The username is optional: a URL can have a password without a username, for
 * example `https://:2024#Se/cret@example.org`. An empty username keeps the
 * pattern from matching a valid URL with a port and an at sign in the query or
 * fragment only when the part before the colon is empty too, which such a URL
 * cannot have.
 */
const DIGIT_FIRST_USERINFO_PATTERN = String.raw`(?:[^:?#\s./\\]+)?:\d+[?#]`;

/**
 * Matches malformed userinfo where a password starts with digits and then
 * contains `?` or `#`, for example `admin:2024#Secret1@example.org`.
 */
const DIGIT_FIRST_USERINFO_REGEXP = new RegExp(`^${DIGIT_FIRST_USERINFO_PATTERN}`);

/**
 * Matches a URL prefix and the first at sign of malformed userinfo where a
 * password starts with digits and then contains `?` or `#`, for example
 * `https://admin:2024#Secret1@example.org`.
 *
 * The first at sign after `?` or `#` is the first candidate separator. The
 * leak-safe redaction uses the last at sign before a path, query, or fragment
 * delimiter, or the last at sign in the URL token when there is no delimiter,
 * so a password that contains an at sign is removed too. See
 * {@link getDigitFirstSeparator}.
 *
 * A password can contain `/` and `\` after `?` or `#`, for example
 * `admin:2024#Se/cret`, so the candidate does not stop at them. The username
 * before the colon still has no dot, so a dotted host cannot match: only a
 * single-label host with a numeric port and an at sign in the query or
 * fragment becomes a wrong redaction, as it already does for the other
 * single-label forms.
 */
const DIGIT_FIRST_URL_REGEXP = new RegExp(
    String.raw`^((?:[a-z][a-z0-9+.-]+:[/\\]*)|(?:[/\\]{2,}))(${DIGIT_FIRST_USERINFO_PATTERN}[^@]*)@`,
    'i',
);

/**
 * Checks that a malformed userinfo match contains a password that starts with
 * digits and then contains `?` or `#`.
 *
 * The WHATWG parser accepts this string as a host, a port, and a query or a
 * fragment, so the parser cannot detect the credentials. The redaction accepts
 * the form because a leak in text is worse than a wrong host. The parser still
 * leaves the value unchanged, so the credentials are not sent as Basic auth.
 *
 * `localhost` is treated like any other part before the colon, even though it
 * can be a host: `https://localhost:2024#Secret1@example.org/f.txt` is
 * redacted, and so is the valid `https://localhost:8080#contact@example.org`.
 * A leak is worse than a wrong host in display text. A single-label host after
 * the at sign is redacted for the same reason, as in
 * {@link SINGLE_LABEL_HOST_REGEXP}. An IPv6 literal cannot match
 * {@link DIGIT_FIRST_USERINFO_REGEXP}: it has a colon inside the brackets, so
 * the username part ends at that colon.
 *
 * @param userinfo Userinfo component of the match.
 * @param tail Text after the at sign up to the first whitespace or quote.
 *
 * @returns `true` if the match contains malformed userinfo.
 */
const isDigitFirstMalformedUserinfo = (userinfo: string, tail: string): boolean => {
    if (!DIGIT_FIRST_USERINFO_REGEXP.test(userinfo)) {
        return false;
    }

    return MALFORMED_USERINFO_TAIL_REGEXP.test(tail)
        || SINGLE_LABEL_HOST_REGEXP.test(tail);
};

/**
 * Sticky variants of the userinfo regexps.
 *
 * The `lastIndex` property points to the URL start, so the function does not
 * copy the text before the URL.
 */
const VALID_USERINFO_STICKY_REGEXP = new RegExp(
    VALID_USERINFO_REGEXP.source.replace(/^\^/, ''),
    'iy',
);

/**
 * Matches only the scheme or the protocol-relative prefix of a userinfo
 * match. The userinfo part is matched separately, because its greedy scan to
 * the last at sign can walk the rest of a long token for every scheme-like
 * prefix.
 */
const USERINFO_PREFIX_REGEXP = new RegExp(`^${USERINFO_PREFIX_PATTERN}`, 'i');
const USERINFO_PREFIX_STICKY_REGEXP = new RegExp(
    USERINFO_PREFIX_REGEXP.source.replace(/^\^/, ''),
    'iy',
);

const USERINFO_STICKY_REGEXP = new RegExp(
    USERINFO_REGEXP.source.replace(/^\^/, ''),
    'iy',
);
const DIGIT_FIRST_STICKY_REGEXP = new RegExp(
    DIGIT_FIRST_URL_REGEXP.source.replace(/^\^/, ''),
    'iy',
);
const DIGIT_FIRST_USERINFO_STICKY_REGEXP = new RegExp(DIGIT_FIRST_USERINFO_PATTERN, 'y');

/**
 * Monotonic scan positions for the userinfo tail check of one text.
 */
interface UserinfoTailScan {
    /**
     * Offset of the next at sign at or after the last searched offset, or
     * `Number.POSITIVE_INFINITY` if there is none.
     */
    atSign: number;

    /**
     * Offset of the next userinfo terminator at or after the last searched
     * offset, or `Number.POSITIVE_INFINITY` if there is none.
     */
    terminator: number;

    /**
     * Offset of the last at sign before `lastAtSignTerminator`, or -1 if there
     * is none.
     */
    lastAtSign: number;

    /**
     * Offset of the terminator that the cached last at sign belongs to.
     */
    lastAtSignTerminator: number;

    /**
     * Offset of the last at sign before `broadTerminator`, or -1 if there is
     * none.
     */
    broadAtSign: number;

    /**
     * Offset where the cached broad scan started.
     */
    broadFrom: number;

    /**
     * Offset of the first `/` or `\` at or after `broadFrom`, or
     * `Number.POSITIVE_INFINITY` if there is none.
     */
    broadTerminator: number;
}

/**
 * Creates an empty userinfo tail scan cache.
 *
 * @returns Empty scan cache.
 */
const createUserinfoTailScan = (): UserinfoTailScan => ({
    atSign: -1,
    terminator: -1,
    lastAtSign: -1,
    lastAtSignTerminator: -1,
    broadAtSign: -1,
    broadFrom: -1,
    broadTerminator: -1,
});

/**
 * Matches a character that ends the userinfo component of a valid URL.
 */
const USERINFO_TERMINATOR_REGEXP = /[/\\?#]/g;

/**
 * Matches a character that ends the broad userinfo component of a URL.
 */
const BROAD_USERINFO_TERMINATOR_REGEXP = /[/\\]/g;

/**
 * Returns the first at sign at or after an offset.
 *
 * The result is cached in the scan object. The caller queries offsets that do
 * not decrease, so each text is searched at most once between two matches.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text where the search starts.
 * @param scan Scan cache for the text.
 *
 * @returns Offset of the at sign, or `Number.POSITIVE_INFINITY` if there is
 * none.
 */
const getNextAtSign = (text: string, from: number, scan: UserinfoTailScan): number => {
    if (scan.atSign < from) {
        const index = text.indexOf('@', from);
        scan.atSign = index === -1 ? Number.POSITIVE_INFINITY : index;
    }

    return scan.atSign;
};

/**
 * Returns the first userinfo terminator at or after an offset.
 *
 * The result is cached in the scan object. The caller queries offsets that do
 * not decrease, so each text is searched at most once between two matches.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text where the search starts.
 * @param scan Scan cache for the text.
 *
 * @returns Offset of the terminator, or `Number.POSITIVE_INFINITY` if there
 * is none.
 */
const getNextUserinfoTerminator = (text: string, from: number, scan: UserinfoTailScan): number => {
    if (scan.terminator < from) {
        USERINFO_TERMINATOR_REGEXP.lastIndex = from;
        const match = USERINFO_TERMINATOR_REGEXP.exec(text);
        scan.terminator = match === null ? Number.POSITIVE_INFINITY : match.index;
    }

    return scan.terminator;
};

/**
 * Returns the last at sign before the first userinfo terminator at or after an
 * offset.
 *
 * The result is cached in the scan object. The caller queries offsets that do
 * not decrease, so each token is searched at most once. The search stops at
 * the terminator, so a token without an at sign does not read the text after
 * it.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text where the search starts.
 * @param scan Scan cache for the text.
 *
 * @returns Offset of the last at sign, or -1 if there is none.
 */
const getLastUserinfoAtSign = (text: string, from: number, scan: UserinfoTailScan): number => {
    const terminator = getNextUserinfoTerminator(text, from, scan);

    if (scan.lastAtSignTerminator === terminator) {
        return scan.lastAtSign >= from ? scan.lastAtSign : -1;
    }

    let atSign = -1;

    for (let index = from; index < terminator && index < text.length; index += 1) {
        if (text[index] === '@') {
            atSign = index;
        }
    }

    scan.lastAtSign = atSign;
    scan.lastAtSignTerminator = terminator;

    return atSign;
};

/**
 * Returns the last at sign of the broad userinfo match at or after an offset.
 *
 * The broad match ends at the first `/` or `\`, but it can cross `?` and `#`.
 * The result is cached in the scan object. The caller queries offsets that do
 * not decrease, so each token is searched at most once. A token without an at
 * sign does not read the text after it.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text where the search starts.
 * @param scan Scan cache for the text.
 *
 * @returns Offset of the last at sign, or -1 if there is none.
 */
const getLastBroadUserinfoAtSign = (
    text: string,
    from: number,
    scan: UserinfoTailScan,
): number => {
    if (from < scan.broadFrom || from > scan.broadTerminator) {
        BROAD_USERINFO_TERMINATOR_REGEXP.lastIndex = from;
        const match = BROAD_USERINFO_TERMINATOR_REGEXP.exec(text);
        const terminator = match === null ? Number.POSITIVE_INFINITY : match.index;
        let atSign = -1;

        for (let index = from; index < terminator && index < text.length; index += 1) {
            if (text[index] === '@') {
                atSign = index;
            }
        }

        scan.broadFrom = from;
        scan.broadTerminator = terminator;
        scan.broadAtSign = atSign;
    }

    return scan.broadAtSign >= from ? scan.broadAtSign : -1;
};

/**
 * Checks that a valid userinfo match exists after a prefix.
 *
 * A valid userinfo component ends at the last at sign before the first `/`,
 * `\`, `?`, or `#`. The check looks only for the first at sign and the first
 * terminator: if the at sign comes first, the greedy match exists.
 *
 * The scan cache is shared by all matches of one text, and the match offsets
 * do not decrease, so a far at sign is searched once instead of once per
 * scheme-like prefix.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text after the URL prefix.
 * @param scan Scan cache for the text.
 *
 * @returns `true` if an at sign comes before the first userinfo terminator.
 */
const hasValidUserinfoTail = (text: string, from: number, scan: UserinfoTailScan): boolean => {
    const atSign = getNextAtSign(text, from, scan);

    if (atSign === Number.POSITIVE_INFINITY) {
        return false;
    }

    return atSign < getNextUserinfoTerminator(text, from, scan);
};

/**
 * Matches a URL with a userinfo component inside arbitrary text. The prefix
 * must contain a scheme or at least two slashes, so an at sign in a plain path
 * or a rule is not treated as a userinfo separator. Whitespace, quotes and
 * angle brackets end the userinfo component, so several URLs in one text and
 * a colon in a sentence are not merged into one match.
 */
const URL_WITH_USERINFO_REGEXP = /((?<![a-z0-9+.-])(?:[a-z][a-z0-9+.-]+:[/\\]*)|(?<![/\\])[/\\]{2,})([^/\\\s<>'"]*)@/gi;

/**
 * Matches a URL whose userinfo component contains a colon. The password can
 * contain spaces, question marks, hash signs and at signs. The part before the
 * colon must not contain these characters, so a colon in a sentence is not
 * treated as a credential separator.
 */
const URL_WITH_COLON_USERINFO_REGEXP = new RegExp(
    String.raw`((?<![a-z0-9+.-])(?:[a-z][a-z0-9+.-]+:[/\\]*)|(?<![/\\])[/\\]{2,})`
    + String.raw`([^/\\\s<>'":?#]+:\S[^/\\<>\n\r'"]*)@`,
    'gi',
);

/**
 * Checks that a userinfo match contains credentials rather than an at sign in
 * a path or a query.
 *
 * A scheme without slashes is a credential form only for HTTP and HTTPS.
 * When the userinfo component contains `?`, `#` or whitespace, the match is
 * credentials only if the `:` separator comes before the first of these
 * characters. This keeps `https://example.org?email=user@example.org`
 * unchanged.
 *
 * @param prefix Matched scheme or protocol-relative prefix.
 * @param userinfo Matched userinfo component.
 *
 * @returns `true` if the match contains credentials.
 */
const isCredentialsMatch = (prefix: string, userinfo: string): boolean => {
    if (isNonHttpSchemeWithoutSlashes(prefix)) {
        return false;
    }

    const ambiguousIndex = userinfo.search(AMBIGUOUS_USERINFO_REGEXP);
    if (ambiguousIndex === -1) {
        return true;
    }

    const separatorIndex = userinfo.indexOf(':');

    return separatorIndex !== -1 && separatorIndex < ambiguousIndex;
};

/**
 * Matches a protocol-relative URL prefix.
 */
const PROTOCOL_RELATIVE_REGEXP = /^[/\\]{2}/;

/**
 * Base URL used to parse a protocol-relative URL, which the WHATWG parser
 * cannot parse without a base.
 */
const PROTOCOL_RELATIVE_BASE_URL = 'https://example.invalid';

/**
 * Parses a URL with the WHATWG URL parser.
 *
 * A protocol-relative URL is parsed against a dummy base, so its authority and
 * query are recognized too.
 *
 * @param url URL to parse.
 *
 * @returns Parsed URL, or undefined if the URL cannot be parsed.
 */
const tryParseUrl = (url: string): URL | undefined => {
    try {
        return new URL(url);
    } catch {
        if (!PROTOCOL_RELATIVE_REGEXP.test(url)) {
            return undefined;
        }

        try {
            return new URL(url, PROTOCOL_RELATIVE_BASE_URL);
        } catch {
            return undefined;
        }
    }
};

/**
 * Decodes a percent-encoded userinfo component.
 *
 * The WHATWG parser keeps a `%` as is and percent-encodes characters such as
 * a space. For example, the password `50% off` becomes `50%%20off`, which is
 * not a valid percent-encoding and cannot be decoded. In this case the raw
 * value is used, so the credentials are sent as typed.
 *
 * @param value Percent-encoded userinfo component.
 * @param rawValue Raw userinfo component, used if the percent-encoding is
 * malformed.
 *
 * @returns Decoded value, or the raw value if the percent-encoding is
 * malformed.
 */
const decodeUserInfo = (value: string, rawValue = value): string => {
    try {
        return decodeURIComponent(value);
    } catch {
        return rawValue;
    }
};

/**
 * Matches a character that ends a URL candidate for the WHATWG parser.
 */
const URL_CANDIDATE_END_REGEXP = /[/\\?#\s<>'"]/g;

/**
 * Finds the end of a URL candidate for the WHATWG parser.
 *
 * The candidate starts at a URL prefix and ends at the first character that
 * cannot be part of a URL in text. The function uses the `lastIndex` property,
 * so it does not copy the text after the position.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text where the search starts.
 *
 * @returns Offset of the first character that ends the candidate.
 */
const getCandidateEnd = (text: string, from: number): number => {
    URL_CANDIDATE_END_REGEXP.lastIndex = from;
    const match = URL_CANDIDATE_END_REGEXP.exec(text);

    return match === null ? text.length : match.index;
};

/**
 * Matches the first character that ends the part of a userinfo component
 * before the separator of the malformed form.
 */
const MALFORMED_USERINFO_START_END_REGEXP = /[:\s?#]/g;

/**
 * Returns the offset of the colon that starts the malformed userinfo form.
 *
 * {@link MALFORMED_USERINFO_REGEXP} needs a colon directly before `?` or `#`,
 * and no `:`, `?`, `#`, or whitespace before that colon. The check reads the
 * text only up to the first of these characters, so a long userinfo component
 * that cannot have the malformed form is rejected without a scan to the next
 * at sign.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text after the URL prefix.
 *
 * @returns Offset of the colon, or -1 if the userinfo component cannot have
 * the malformed form.
 */
const getMalformedUserinfoColon = (text: string, from: number): number => {
    MALFORMED_USERINFO_START_END_REGEXP.lastIndex = from;
    const match = MALFORMED_USERINFO_START_END_REGEXP.exec(text);

    if (match === null || match[0] !== ':') {
        return -1;
    }

    const nextCharacter = text[match.index + 1];

    return nextCharacter === '?' || nextCharacter === '#' ? match.index : -1;
};

/**
 * Checks that a colon comes before the first `?`, `#`, or whitespace after a
 * prefix.
 *
 * {@link isCredentialsMatch} accepts a broad userinfo match for an HTTP(S)
 * scheme without slashes only when the userinfo separator comes before these
 * characters. The check reads only the start of the token.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text after the URL prefix.
 *
 * @returns `true` if a colon comes before the first ambiguous character.
 */
const hasColonBeforeAmbiguous = (text: string, from: number): boolean => {
    MALFORMED_USERINFO_START_END_REGEXP.lastIndex = from;
    const match = MALFORMED_USERINFO_START_END_REGEXP.exec(text);

    return match !== null && match[0] === ':';
};

/**
 * Checks that the text after a prefix can start a digit-first malformed
 * userinfo component.
 *
 * The check reads only the start of the token, so a long userinfo that cannot
 * start this form is rejected without a scan to the first at sign.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text after the URL prefix.
 *
 * @returns `true` if the text can start the digit-first form.
 */
const canBeDigitFirstUserinfo = (text: string, from: number): boolean => {
    DIGIT_FIRST_USERINFO_STICKY_REGEXP.lastIndex = from;

    return DIGIT_FIRST_USERINFO_STICKY_REGEXP.test(text);
};

/**
 * Checks that the valid userinfo match after a prefix has no host.
 *
 * A special scheme without slashes requires a host, so a candidate that ends
 * at the last at sign cannot have credentials. The check applies only when a
 * URL delimiter directly follows the at sign: `/`, `\`, `?`, `#`, or the end
 * of the text. Whitespace, a quote, or an angle bracket also ends a URL in
 * text, but the WHATWG parser can read a host after such a character, for
 * example when it removes a newline or percent-encodes a space. The caller
 * parses the candidate for those characters.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text after the URL prefix.
 * @param scan Scan cache for the text.
 *
 * @returns `true` if the last valid at sign ends the candidate at a URL
 * delimiter or the end of the text.
 */
const isEmptyUserinfoHost = (text: string, from: number, scan: UserinfoTailScan): boolean => {
    const atSign = getLastUserinfoAtSign(text, from, scan);

    if (atSign === -1) {
        return false;
    }

    const nextCharacter = text[atSign + 1];

    return nextCharacter === undefined
        || nextCharacter === '/'
        || nextCharacter === '\\'
        || nextCharacter === '?'
        || nextCharacter === '#';
};

/**
 * Executes a sticky userinfo regexp at the given offset.
 *
 * @param regexp Sticky userinfo regexp.
 * @param text Text that contains a URL.
 * @param offset Offset of the URL in the text.
 *
 * @returns Match or null.
 */
const execUserinfo = (regexp: RegExp, text: string, offset: number): RegExpExecArray | null => {
    regexp.lastIndex = offset;

    return regexp.exec(text);
};

/**
 * Returns the URL candidate for a userinfo match.
 *
 * {@link parseUrlCredentialsAt} rejects a scheme without slashes when no
 * credentials form is possible, and a candidate without a host, before it
 * searches for the last at sign of a valid userinfo. The candidate is
 * therefore not copied and parsed for every scheme-like prefix in a long
 * token. The remaining calls parse a candidate that starts at a URL prefix and
 * ends at the first terminator.
 *
 * @param text Text that contains a URL.
 * @param offset Offset of the URL in the text.
 * @param match Userinfo match.
 *
 * @returns URL candidate for the WHATWG parser.
 */
const getCandidate = (text: string, offset: number, match: RegExpExecArray): string => {
    const end = getCandidateEnd(text, offset + match[0].length);

    return text.slice(offset, end);
};

/**
 * Matches a character that ends a URL in arbitrary text.
 */
const URL_TERMINATOR_REGEXP = /[\s<>'"]/g;

/**
 * Returns the URL that starts at the given position in a text.
 *
 * The function uses the `lastIndex` property, so it does not copy the text
 * after the position.
 *
 * @param text Text that contains the URL.
 * @param offset Offset of the URL in the text.
 *
 * @returns URL candidate.
 */
const getUrlCandidate = (text: string, offset: number): string => {
    URL_TERMINATOR_REGEXP.lastIndex = offset;
    const match = URL_TERMINATOR_REGEXP.exec(text);
    const end = match === null ? text.length : match.index;

    return text.slice(offset, end);
};

/**
 * Matches a character that ends a host tail: a URL delimiter, whitespace, or a
 * quote.
 */
const HOST_TAIL_END_REGEXP = /[/\\?#\s<>'"]/g;

/**
 * Matches a URL delimiter that can follow a host.
 */
const HOST_TAIL_DELIMITER_REGEXP = /[/\\?#]/;

/**
 * Returns the host tail that starts at the given position in a text.
 *
 * The tail ends at the first URL delimiter, whitespace, or quote. A delimiter
 * is kept, so a single-label host that is followed by a path, a query, or a
 * fragment stays recognizable. The scan stops at the first delimiter, so it
 * does not walk a long path for every userinfo candidate.
 *
 * @param text Text that contains a URL.
 * @param offset Offset of the host in the text.
 *
 * @returns Host tail.
 */
const getHostTail = (text: string, offset: number): string => {
    HOST_TAIL_END_REGEXP.lastIndex = offset;
    const match = HOST_TAIL_END_REGEXP.exec(text);

    if (match === null) {
        return text.slice(offset);
    }

    const end = HOST_TAIL_DELIMITER_REGEXP.test(match[0])
        ? match.index + 1
        : match.index;

    return text.slice(offset, end);
};

/**
 * Matches the character where the authority of a special-scheme URL ends.
 */
const SPECIAL_SCHEME_AUTHORITY_TERMINATOR_REGEXP = /[/\\?#]/g;

/**
 * Returns the offset where the authority of a special-scheme URL ends.
 *
 * The WHATWG parser reads the authority of a special scheme up to the first
 * `/`, `\`, `?`, or `#`. The function uses the `lastIndex` property, so it does
 * not copy the text after the offset.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text after the URL prefix.
 *
 * @returns Offset of the authority end.
 */
const getSpecialSchemeAuthorityEnd = (text: string, from: number): number => {
    SPECIAL_SCHEME_AUTHORITY_TERMINATOR_REGEXP.lastIndex = from;
    const match = SPECIAL_SCHEME_AUTHORITY_TERMINATOR_REGEXP.exec(text);

    return match === null ? text.length : match.index;
};

/**
 * Checks that the broad userinfo match of an HTTP(S) scheme without slashes
 * can still be accepted as credentials.
 *
 * When no valid userinfo match exists, the broad path accepts the match only
 * if the candidate is not a valid URL and {@link isCredentialsMatch} accepts
 * it. The check reads only the authority of the candidate, so it does not parse
 * the rest of a long token. A candidate that the parser accepts cannot be
 * credentials.
 *
 * @param text Text that contains a URL.
 * @param offset Offset of the URL in the text.
 * @param from Offset in the text after the URL prefix.
 *
 * @returns `true` if the broad match can still be accepted as credentials.
 */
const canAcceptCredentialsBroadUserinfo = (
    text: string,
    offset: number,
    from: number,
): boolean => {
    if (!hasColonBeforeAmbiguous(text, from)) {
        return false;
    }

    const authorityEnd = getSpecialSchemeAuthorityEnd(text, from);
    const authorityCandidate = text.slice(offset, authorityEnd);

    return tryParseUrl(authorityCandidate) === undefined;
};

/**
 * Checks that a malformed broad userinfo match can still contain credentials.
 *
 * The caller uses this check for a scheme without slashes that is not HTTP or
 * HTTPS, when no valid userinfo match exists. Such a prefix accepts a broad
 * match only as the malformed form. That form needs a username without a dot
 * and a URL-like tail after the at sign. The check reads only the start of the
 * token and the cached tail position, so a long token is rejected without a
 * scan to every at sign.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text after the URL prefix.
 * @param scan Scan cache for the text.
 *
 * @returns `true` if the broad match can still be accepted.
 */
const canAcceptMalformedBroadUserinfo = (
    text: string,
    from: number,
    scan: UserinfoTailScan,
): boolean => {
    const colonIndex = getMalformedUserinfoColon(text, from);

    if (colonIndex === -1) {
        return false;
    }

    for (let index = from; index < colonIndex; index += 1) {
        if (text[index] === '.') {
            return false;
        }
    }

    const atSign = getLastBroadUserinfoAtSign(text, from, scan);

    if (atSign === -1) {
        return false;
    }

    const tail = getHostTail(text, atSign + 1);

    return MALFORMED_USERINFO_TAIL_REGEXP.test(tail)
        || SINGLE_LABEL_HOST_REGEXP.test(tail);
};

/**
 * Checks that a digit-first broad userinfo match can still contain
 * credentials.
 *
 * The caller uses this check for an HTTP(S) scheme without slashes, when no
 * valid userinfo match exists. The digit-first form needs a URL-like tail
 * after the first at sign. When that tail is not URL-like, the broad form
 * needs a URL-like tail after the last at sign. The check reads the start of
 * the token and the cached at sign positions.
 *
 * @param text Text that contains a URL.
 * @param from Offset in the text after the URL prefix.
 * @param scan Scan cache for the text.
 *
 * @returns `true` if the digit-first match can still be accepted.
 */
const canAcceptDigitFirstBroadUserinfo = (
    text: string,
    from: number,
    scan: UserinfoTailScan,
): boolean => {
    if (!canBeDigitFirstUserinfo(text, from)) {
        return false;
    }

    const firstAtSign = getNextAtSign(text, from, scan);

    if (firstAtSign === Number.POSITIVE_INFINITY) {
        return false;
    }

    const firstTail = getHostTail(text, firstAtSign + 1);

    if (
        MALFORMED_USERINFO_TAIL_REGEXP.test(firstTail)
        || SINGLE_LABEL_HOST_REGEXP.test(firstTail)
    ) {
        return true;
    }

    const broadAtSign = getLastBroadUserinfoAtSign(text, from, scan);

    if (broadAtSign === -1) {
        return false;
    }

    const broadTail = getHostTail(text, broadAtSign + 1);

    return MALFORMED_USERINFO_TAIL_REGEXP.test(broadTail)
        || SINGLE_LABEL_HOST_REGEXP.test(broadTail);
};

/**
 * Separator of a leak-safe digit-first userinfo.
 */
interface DigitFirstSeparator {
    /**
     * Offset in the text after the at sign.
     */
    end: number;

    /**
     * Userinfo component before the at sign.
     */
    userinfo: string;
}

/**
 * Finds the separator of a leak-safe digit-first userinfo.
 *
 * The separator is the last at sign before the first `/`, `\`, `?`, or `#`
 * that follows the first at sign. Without such a delimiter, a later at sign
 * can belong to the password, so the separator is the last at sign in the URL
 * token. This keeps a path, query, or fragment and still removes a password
 * that contains an at sign. When the text after the last at sign is empty, the
 * extended separator would leave no host, but a password part can follow the
 * first at sign, so the extended separator is still preferred: a leak is worse
 * than a missing host in display text.
 *
 * @param text Text that contains the URL.
 * @param offset Offset of the URL in the text.
 * @param match Match of {@link DIGIT_FIRST_STICKY_REGEXP}.
 *
 * @returns Separator data, or undefined if the match is not digit-first
 * userinfo.
 */
const getDigitFirstSeparator = (
    text: string,
    offset: number,
    match: RegExpExecArray,
): DigitFirstSeparator | undefined => {
    const firstEnd = offset + match[0].length;
    const firstUserinfo = match[2];

    // The tail check only reads the start of the tail, up to the first URL
    // delimiter. Bound the tail before the full token scan, so a candidate
    // whose tail cannot be a host is rejected without walking the rest of a
    // long path.
    if (!isDigitFirstMalformedUserinfo(firstUserinfo, getHostTail(text, firstEnd))) {
        return undefined;
    }

    const firstTail = getUrlCandidate(text, firstEnd);
    const lastAtSignIndex = firstTail.lastIndexOf('@');

    if (lastAtSignIndex !== -1) {
        const lastEnd = firstEnd + lastAtSignIndex + 1;
        const delimiterIndex = firstTail.search(/[/\\?#]/);
        let separatorEnd = lastEnd;

        if (delimiterIndex !== -1) {
            const atSignIndex = firstTail.slice(0, delimiterIndex).lastIndexOf('@');

            if (atSignIndex === -1) {
                return { end: firstEnd, userinfo: firstUserinfo };
            }

            separatorEnd = firstEnd + atSignIndex + 1;
        }

        // A later at sign in the token can belong to the password, so the
        // extended separator is used even when the text after it is empty and
        // the host is therefore lost. Falling back to the first at sign would
        // leave the part of the password between the at signs in the text.
        const userinfo = text.slice(offset + match[1].length, separatorEnd - 1);

        return { end: separatorEnd, userinfo };
    }

    return { end: firstEnd, userinfo: firstUserinfo };
};

/**
 * A URL with userinfo found at an offset in a text.
 */
interface ParsedUrlAt {
    /**
     * Scheme or protocol-relative prefix.
     */
    prefix: string;

    /**
     * Offset in the text after the userinfo component and the at sign.
     */
    end: number;

    /**
     * Credentials, or undefined if the userinfo component is empty.
     */
    credentials?: UrlCredentials;
}

/**
 * Finds a URL with userinfo at the given offset in a text.
 *
 * The function does not copy the text before the URL, so it can process every
 * URL in a long line.
 *
 * A non-special scheme without slashes is opaque for the WHATWG parser: it has
 * no authority, so it cannot contain credentials. The function rejects such a
 * prefix before the greedy userinfo scan. A valid match with such a prefix
 * cannot be malformed either: the valid userinfo excludes `?` and `#`, and
 * {@link isCredentialsMatch} rejects the scheme. When no valid match exists,
 * the broad match can still contain the malformed form, so the function
 * continues with the regular path.
 *
 * The tail check uses the scan cache of the caller. The match offsets in
 * {@link stripUrlCredentialsWithScheme} do not decrease, so the cache finds
 * the first at sign, the last at sign before a `/` or `\`, and the last at
 * sign before a `?` or `#` once per text. For a scheme without slashes, the
 * function stops before the greedy userinfo scan when the token cannot
 * contain a valid, malformed, digit-first, or credentials match. An opaque
 * scheme has no authority, and a special scheme without slashes has a host
 * only when the valid userinfo match exists.
 *
 * @param text Text that may contain a URL.
 * @param offset Offset of the URL in the text.
 * @param leakSafe Whether to accept malformed userinfo whose password starts
 * with digits and then contains `?` or `#`. The redaction of error text uses
 * this mode. The parser leaves the value unchanged, because it is a valid URL
 * with a port and an at sign in the query or fragment. The match keeps a path,
 * query, or fragment that follows the host and otherwise ends at the last at
 * sign in the URL token, so a password that contains an at sign is removed
 * too. Text after the URL stays unless an at sign follows it: the text between
 * the URL and that at sign can belong to a password, so the match removes it
 * together with the at sign. For example, the match removes `' for admin` in
 * `Failed to request 'https://a:1#b' for admin@example.org` and ends after the
 * `example.org` that follows.
 *
 * @param scan Scan cache for the text.
 *
 * @returns The URL data, or undefined if the URL has no userinfo.
 */
const parseUrlCredentialsAt = (
    text: string,
    offset: number,
    leakSafe = false,
    scan: UserinfoTailScan = createUserinfoTailScan(),
): ParsedUrlAt | undefined => {
    const prefixMatch = execUserinfo(USERINFO_PREFIX_STICKY_REGEXP, text, offset);
    let validMatch: RegExpExecArray | null;

    if (prefixMatch === null) {
        validMatch = null;
    } else if (isOpaqueSchemeWithoutSlashes(prefixMatch[1])) {
        // An opaque URL has no authority, so it cannot have credentials. A
        // valid userinfo match cannot be malformed either, because it excludes
        // `?` and `#`, and `isCredentialsMatch()` rejects a non-special scheme
        // without slashes. Reject such a match before the userinfo scan: the
        // scan ends at the last at sign of the token, so a scheme-like prefix
        // near the start of a long token would make the pass quadratic.
        const prefixEnd = offset + prefixMatch[0].length;

        if (hasValidUserinfoTail(text, prefixEnd, scan)) {
            return undefined;
        }

        // Without a valid userinfo match, the broad match can still contain
        // the malformed form. That form needs a URL-like tail after the at
        // sign. The check reads only the start of the token and the cached
        // tail position, so a long token is rejected without a scan to every
        // at sign.
        if (!canAcceptMalformedBroadUserinfo(text, prefixEnd, scan)) {
            return undefined;
        }

        validMatch = null;
    } else if (isNonHttpSchemeWithoutSlashes(prefixMatch[1])) {
        const prefixEnd = offset + prefixMatch[0].length;

        // A special scheme without slashes needs a host, and the parser reads
        // no host when the candidate ends at the last at sign. The valid and
        // broad candidates then have no credentials. Only the malformed form
        // can still match, so check its start and the cached tail position
        // before the greedy userinfo scan and the candidate parse.
        if (
            isEmptyUserinfoHost(text, prefixEnd, scan)
            && !canAcceptMalformedBroadUserinfo(text, prefixEnd, scan)
        ) {
            return undefined;
        }

        validMatch = execUserinfo(VALID_USERINFO_STICKY_REGEXP, text, offset);

        // Without a valid userinfo match, the broad match can still contain
        // the malformed form. That form needs a URL-like tail after the at
        // sign.
        if (validMatch === null && !canAcceptMalformedBroadUserinfo(text, prefixEnd, scan)) {
            return undefined;
        }
    } else if (HTTP_SCHEME_REGEXP.test(prefixMatch[1])) {
        const prefixEnd = offset + prefixMatch[0].length;

        validMatch = execUserinfo(VALID_USERINFO_STICKY_REGEXP, text, offset);

        // Without a valid userinfo match, the broad path can still accept the
        // malformed form, the digit-first form, or a credentials match on a
        // candidate that the parser rejects. Reject the prefix before the
        // greedy scan when none of them is possible, so a long token with many
        // scheme-like prefixes stays linear.
        if (
            validMatch === null
            && !canAcceptMalformedBroadUserinfo(text, prefixEnd, scan)
            && !canAcceptDigitFirstBroadUserinfo(text, prefixEnd, scan)
            && !canAcceptCredentialsBroadUserinfo(text, offset, prefixEnd)
        ) {
            return undefined;
        }
    } else {
        validMatch = execUserinfo(VALID_USERINFO_STICKY_REGEXP, text, offset);
    }

    const validCandidate = validMatch === null ? undefined : getCandidate(text, offset, validMatch);
    const validParsedUrl = validCandidate === undefined ? undefined : tryParseUrl(validCandidate);

    let match = validMatch;
    let parsedUrl = validParsedUrl;
    let leakSafeEnd: number | undefined;
    let leakSafeUserinfo: string | undefined;

    if (match === null || parsedUrl === undefined) {
        const broadMatch = execUserinfo(USERINFO_STICKY_REGEXP, text, offset);

        const digitFirstMatch = leakSafe
            ? execUserinfo(DIGIT_FIRST_STICKY_REGEXP, text, offset)
            : null;
        const digitFirstSeparator = digitFirstMatch === null
            ? undefined
            : getDigitFirstSeparator(text, offset, digitFirstMatch);

        if (broadMatch === null) {
            // The broad match ends at `/` and `\`, so a password that
            // contains one of them after `?` or `#` leaves no broad match.
            // Only the digit-first form can still identify the userinfo.
            if (digitFirstMatch === null || digitFirstSeparator === undefined) {
                return undefined;
            }

            match = digitFirstMatch;
            leakSafeEnd = digitFirstSeparator.end;
            leakSafeUserinfo = digitFirstSeparator.userinfo;
        } else {
            const candidate = getCandidate(text, offset, broadMatch);
            const candidateParsedUrl = tryParseUrl(candidate);
            const userinfo = broadMatch[2];
            // The candidate ends at the first `/`, so it can keep only the
            // host, for example `localhost` in
            // `http://admin:#Secret1@localhost/f.txt`. The tail is read from
            // the text to recognize a single-label host with a path, query,
            // fragment, or at the end of the value.
            const tail = getHostTail(text, offset + broadMatch[0].length);
            const isMalformedUserinfo = isMalformedUserinfoForm(userinfo, tail);

            if (candidateParsedUrl === undefined) {
                // A malformed URL cannot be parsed, so the whole candidate is
                // a malformed userinfo component if the heuristics accept it.
                if (!isMalformedUserinfo && !isCredentialsMatch(broadMatch[1], userinfo)) {
                    return undefined;
                }

                if (digitFirstMatch !== null && digitFirstSeparator !== undefined) {
                    match = digitFirstMatch;
                    leakSafeEnd = digitFirstSeparator.end;
                    leakSafeUserinfo = digitFirstSeparator.userinfo;
                } else {
                    match = broadMatch;
                }
            } else if (validMatch === null && !isMalformedUserinfo) {
                // The WHATWG parser accepts the candidate and finds no
                // credentials. The at sign is in the query, the fragment, or
                // the following text. Accept only the malformed form where a
                // colon comes directly before `?` or `#`, or the leak-safe
                // form where a password starts with digits and then contains
                // `?` or `#`. The text after the at sign must look like the
                // rest of a URL.
                if (digitFirstMatch === null || digitFirstSeparator === undefined) {
                    if (!leakSafe) {
                        return undefined;
                    }

                    // The first at sign is followed by whitespace, so the
                    // text after it is not a URL tail. A password can contain
                    // `@` and a space, so fall back to the broad match when it
                    // is the digit-first form; a leak is worse than prose
                    // after the URL.
                    if (!isDigitFirstMalformedUserinfo(broadMatch[2], tail)) {
                        return undefined;
                    }

                    match = broadMatch;
                } else {
                    // The match ends at the separator that
                    // `getDigitFirstSeparator()` picks, so a password that
                    // contains an at sign is removed too. A query or fragment
                    // after the first at sign is kept, and text after the
                    // token is removed only up to the separator.
                    match = digitFirstMatch;
                    leakSafeEnd = digitFirstSeparator.end;
                    leakSafeUserinfo = digitFirstSeparator.userinfo;
                }
            } else {
                match = broadMatch;
            }

            parsedUrl = candidateParsedUrl;
        }
    }

    const [, prefix, matchUserinfo] = match;
    const userinfo = leakSafeUserinfo ?? matchUserinfo;
    const end = leakSafeEnd ?? offset + match[0].length;

    const separatorIndex = userinfo.indexOf(':');
    const rawUsername = separatorIndex === -1
        ? userinfo
        : userinfo.slice(0, separatorIndex);
    const rawPassword = separatorIndex === -1
        ? ''
        : userinfo.slice(separatorIndex + 1);

    // The WHATWG parser accepts a whitespace in the username, which the
    // conservative match rejects, so prefer the userinfo that it finds. A `%`
    // that does not start a valid percent-encoding makes the decoded part
    // unusable, so the raw part is used then.
    if (parsedUrl !== undefined && (parsedUrl.username !== '' || parsedUrl.password !== '')) {
        return {
            prefix,
            end,
            credentials: {
                username: decodeUserInfo(parsedUrl.username, rawUsername),
                password: decodeUserInfo(parsedUrl.password, rawPassword),
            },
        };
    }

    const tail = getHostTail(text, end);

    if (
        !isMalformedUserinfoForm(userinfo, tail)
        && !isCredentialsMatch(prefix, userinfo)
    ) {
        return undefined;
    }

    const username = decodeUserInfo(rawUsername);
    const password = decodeUserInfo(rawPassword);

    if (username === '' && password === '') {
        return { prefix, end };
    }

    return {
        prefix,
        end,
        credentials: {
            username,
            password,
        },
    };
};

/**
 * Splits a URL into the URL without the userinfo component and the
 * credentials from that component.
 *
 * The function also accepts protocol-relative URLs, which `new URL()` cannot
 * parse without a base URL, and malformed URLs with a scheme followed by zero
 * or more slashes or backslashes, for example `https:/user:password@example.org`.
 * Empty credentials, for example `https://:@example.org`, are treated as no
 * userinfo, as `new URL()` and `fetch` treat such a URL.
 *
 * When the WHATWG parser accepts the URL, the authority ends at the first
 * `/`, `\`, `?` or `#`, so an at sign in the query or fragment is not treated
 * as a userinfo separator. The parser also accepts whitespace in the
 * username, so its userinfo is used when the URL has one. A `%` that does not
 * start a valid percent-encoding makes the decoded part unusable, so the raw
 * part is used then.
 *
 * @param url URL that may contain a username and a password.
 *
 * @returns The URL without userinfo and the credentials, if the URL has
 * userinfo.
 */
export const parseUrlCredentials = (url: string): ParsedUrl => {
    const parsedUrl = parseUrlCredentialsAt(url, 0);

    if (parsedUrl === undefined) {
        return { url };
    }

    const sanitizedUrl = `${parsedUrl.prefix}${url.slice(parsedUrl.end)}`;

    if (parsedUrl.credentials === undefined) {
        return { url: sanitizedUrl };
    }

    return {
        url: sanitizedUrl,
        credentials: parsedUrl.credentials,
    };
};

/**
 * Matches the start of a URL inside a path or other text. The scheme needs at
 * least two characters, so a Windows drive letter is not a scheme.
 */
const EMBEDDED_URL_REGEXP = /(?<![a-z0-9+.-])(?:[a-z][a-z0-9+.-]+:[/\\]*|[/\\]{2,})/gi;

/**
 * Removes the userinfo component from every URL that has a scheme or a
 * protocol-relative prefix in a value.
 *
 * This is the scheme-aware part of {@link stripUrlCredentials}. A URL can
 * start at the beginning of the value or inside a path, for example
 * `/filters/https:/user:password@example.org/filter.txt`. An error line can
 * contain several URLs, so the function processes every one of them.
 *
 * The function also removes malformed credentials that the WHATWG URL parser
 * does not detect, for example a password that contains `?` or `#`:
 * `https://user:pa#ss@example.org/filter.txt`.
 *
 * A protocol-relative candidate without a colon in the userinfo is usually
 * rule syntax, for example `//scriptlet(...)` or `xpath(//*[...])`, not a URL
 * with a password. It can be a username without a password, which has nothing
 * to redact, so the function leaves such a candidate unchanged.
 *
 * A password that starts with digits and then contains `?` or `#`, for
 * example `admin:2024#Secret1@example.org`, is recognized for redaction. The
 * WHATWG parser accepts this value as a URL with a port and an at sign in the
 * query or fragment, so {@link parseUrlCredentials} leaves it unchanged. A
 * leak in text is worse than a wrong host, so the redaction removes it anyway.
 * The redaction keeps a path, query, or fragment that follows the host and
 * otherwise ends at the last at sign in the URL token, so a password that
 * contains an at sign is removed too. Text after the URL stays unless an at
 * sign follows it: the text between the URL and that at sign can belong to a
 * password, so the redaction removes it together with the at sign. For
 * example, `https://admin:2024#Secret1@example.org?a@b` becomes
 * `https://example.org?a@b`, `https://fileserver:8080?x@example.org&y@z`
 * becomes `https://z`, and
 * `Read https://admin:2024#Secret1@ and user@example.com now` becomes
 * `Read https://example.com now`. When a statement continues after a quoted
 * URL, the removed text can include the closing quote:
 * `Failed to request 'https://a:1#b' for admin@example.org` becomes
 * `Failed to request 'https://example.org`.
 *
 * A dotted part before the colon is a host with a port and stays unchanged.
 * `localhost` is treated like any other part before the colon, even though it
 * can be a host: both `https://localhost:2024#Secret1@example.org/f.txt` and
 * the valid `https://localhost:8080#contact@example.org` are redacted, because
 * a leak is worse than a wrong host in display text. A valid URL whose
 * single-label host has a numeric port and an at sign in the query or
 * fragment with no path after the port, for example
 * `https://fileserver:8080#x@example.org`, is read as credentials too. A path
 * after the port keeps the value unchanged, for example
 * `https://myhost:8080/path?email=user@example.com`: the digit-first form
 * needs the colon, the digits, and the query or fragment to follow the URL
 * prefix directly.
 *
 * A non-special scheme without slashes has no authority for the WHATWG parser,
 * so it cannot contain credentials. The function rejects such a prefix before
 * the greedy userinfo scan, and it rejects other prefixes when the token cannot
 * contain a credential form. A prefix that still needs that scan reads the rest
 * of the token, so a value that repeats such a prefix is quadratic, for example
 * `http:a:1?@` repeated. The growth tests in `test/common/url.test.ts` pin the
 * shapes that stay linear.
 *
 * @param url Value that may contain URLs with a username and a password.
 *
 * @returns Value without the userinfo components.
 */
const stripUrlCredentialsWithScheme = (url: string): string => {
    if (!url.includes('@')) {
        return url;
    }

    let result = '';
    let lastIndex = 0;
    // The match offsets increase, so one scan cache serves the whole value.
    const scan = createUserinfoTailScan();

    for (const match of url.matchAll(EMBEDDED_URL_REGEXP)) {
        const { index = 0 } = match;

        if (index < lastIndex) {
            continue;
        }

        const parsedUrl = parseUrlCredentialsAt(url, index, true, scan);

        if (parsedUrl === undefined) {
            continue;
        }

        const userinfo = url.slice(index + parsedUrl.prefix.length, parsedUrl.end - 1);

        if (PROTOCOL_RELATIVE_REGEXP.test(parsedUrl.prefix) && !userinfo.includes(':')) {
            continue;
        }

        result += url.slice(lastIndex, index) + parsedUrl.prefix;
        lastIndex = parsedUrl.end;
    }

    if (lastIndex === 0) {
        return url;
    }

    return result + url.slice(lastIndex);
};

/**
 * Scheme used to parse a scheme-less value as a URL.
 */
const STRIP_CREDENTIALS_PLACEHOLDER = 'http://';

/**
 * Matches a value that starts with a scheme and a slash or a backslash, for
 * example `https://`, `https:/`, or `https:\`.
 *
 * A scheme-less value has no slash after the colon. A real URL can contain a
 * `name:value@` segment in a path or a query, so the scheme-less pass must not
 * rewrite it.
 */
const SCHEME_WITH_SLASHES_REGEXP = /^[a-z][a-z0-9+.-]+:[\\/]/i;

/**
 * Checks that a value can start with a userinfo component.
 *
 * A userinfo component has a colon between the username and the password. The
 * username can contain an at sign, as in
 * `email@example.com:secret@example.org`, so the last at sign separates the
 * userinfo from the host. A scheme-less value can be a local path whose file
 * name contains an at sign, for example `filters/user@example.txt`. The URL
 * parser removes that at sign as a username when a scheme is present, so the
 * scheme-less pass must not try such a value.
 *
 * The query and the fragment are not part of the scheme-less userinfo here.
 * A colon after the first `?` or `#` does not start a userinfo component, so
 * an at sign in the path stays a path. The malformed-password form whose `#`
 * or `?` follows the colon, for example
 * `admin:2024#Secret1@example.org/filter.txt`, is still userinfo.
 *
 * The include target guard and the credential redaction use this check, so the
 * rejection and the redaction cannot drift apart.
 *
 * @param value Value that is parsed with a placeholder scheme.
 *
 * @returns `true` if a colon before the first `?` or `#` precedes the last at
 * sign.
 */
export const startsWithUserinfo = (value: string): boolean => {
    const colonIndex = value.indexOf(':');
    const atSignIndex = value.lastIndexOf('@');

    if (colonIndex === -1 || atSignIndex === -1 || colonIndex > atSignIndex) {
        return false;
    }

    const delimiterIndex = value.search(/[?#]/);

    return delimiterIndex === -1 || colonIndex < delimiterIndex;
};

/**
 * Matches an absolute Windows drive prefix, for example `C:\` or `C:/`.
 *
 * A drive-relative path such as `C:file@2x.txt` has no separator, so it
 * cannot be told apart from a one-letter username, for example
 * `u:pass@example.org`. The prefix is not treated as a drive then, because a
 * password in a message is worse than a shortened path.
 */
const WINDOWS_DRIVE_PREFIX_REGEXP = /^[a-zA-Z]:[\\/]/;

/**
 * Matches a character that starts the query or the fragment of a scheme-less
 * value.
 */
const PATH_END_REGEXP = /[?#]/;

/**
 * Matches whitespace in a scheme-less value.
 */
const WHITESPACE_REGEXP = /\s/;

/**
 * Matches a character that separates path segments in a scheme-less value.
 */
const PATH_SEPARATOR_REGEXP = /[/\\]/;

/**
 * Returns the offset of the at sign that separates the userinfo from the host
 * in a scheme-less path segment.
 *
 * The query and the fragment are not part of the userinfo. The last at sign
 * before the first `?` or `#` separates the userinfo when it comes after the
 * colon, for example `email@example.com:secret@host?x=a@b`. When that at sign
 * comes before the colon, or the `?` or `#` comes first, the character belongs
 * to the password and the separator is the last at sign of the segment, for
 * example `first.last:2024#Secret1@host`.
 *
 * @param segment Scheme-less path segment.
 *
 * @returns Offset of the separating at sign, or `-1` if the segment does not
 * start with userinfo.
 */
const getSegmentAtSignIndex = (segment: string): number => {
    if (!startsWithUserinfo(segment)) {
        return -1;
    }

    const colonIndex = segment.indexOf(':');
    const delimiterIndex = segment.search(PATH_END_REGEXP);
    const authorityEnd = delimiterIndex === -1 ? segment.length : delimiterIndex;
    const authorityAtSignIndex = segment
        .slice(0, authorityEnd)
        .lastIndexOf('@');

    // The at sign before the delimiter can be the one in the username, which
    // is before the colon. It is not the separator then, so the delimiter
    // belongs to the password.
    return authorityAtSignIndex > colonIndex
        ? authorityAtSignIndex
        : segment.lastIndexOf('@');
};

/**
 * Finds the end of the userinfo component that starts at the given offset in a
 * scheme-less value.
 *
 * The function is used for a segment that contains the first `?` or `#`, where
 * a malformed password can contain that character before the at sign. The
 * scheme-aware leak-safe pass identifies the at sign, including the case where
 * the password contains a separator and the at sign is in a later segment.
 *
 * A username that looks like a host with a port, for example
 * `first.last:2024#Secret1@host`, has no userinfo for the parser: the part
 * before the colon has a dot. The first path segment then gives the separator
 * through {@link getSegmentAtSignIndex}, the same rule as
 * {@link startsWithUserinfo}.
 *
 * @param value Value without a scheme.
 * @param offset Offset at which a userinfo component can start.
 *
 * @returns Offset after the at sign, or `undefined` if the offset has no
 * userinfo.
 */
const getUserinfoEnd = (value: string, offset: number): number | undefined => {
    const colonIndex = value.indexOf(':', offset);
    const atSignIndex = value.lastIndexOf('@');

    if (colonIndex === -1 || atSignIndex < offset || colonIndex >= atSignIndex) {
        return undefined;
    }

    const candidate = value.slice(offset);
    const segmentEnd = candidate.search(PATH_SEPARATOR_REGEXP);
    const firstSegment = segmentEnd === -1 ? candidate : candidate.slice(0, segmentEnd);
    const atSignIndexInSegment = getSegmentAtSignIndex(firstSegment);

    if (atSignIndexInSegment !== -1) {
        return offset + atSignIndexInSegment + 1;
    }

    const valueWithPlaceholder = `${STRIP_CREDENTIALS_PLACEHOLDER}${candidate}`;
    const parsedUrl = parseUrlCredentialsAt(valueWithPlaceholder, 0, true);

    if (parsedUrl === undefined) {
        return undefined;
    }

    return offset + parsedUrl.end - STRIP_CREDENTIALS_PLACEHOLDER.length;
};

/**
 * Removes the userinfo component from a scheme-less value.
 *
 * The function scans the path before the query or the fragment segment by
 * segment. A userinfo component can start only at the beginning of a path
 * segment, and the last at sign of a segment is the separator, so a Basic-auth
 * username can contain an at sign, for example `user@name:pass@example.org`. A
 * segment without a userinfo colon before its at sign, for example
 * `filters/user@example.txt`, stays unchanged.
 *
 * A password that contains a raw slash or backslash, for example
 * `user:pa/ss@example.org/x.txt`, has no property that tells it apart from a
 * path segment, so it stays unchanged. The same segment is parsed with the
 * scheme-aware pass when its `?` or `#` is part of the password, for example
 * `admin:2024#Se/cret@example.org/filter.txt`.
 *
 * An at sign in the query or the fragment is not a userinfo separator, so the
 * scan stops when the query or the fragment starts. A path with many
 * separators is read once, so it stays fast.
 *
 * An absolute Windows drive can look like a userinfo component, as in
 * `C:\user@file.txt`. A scheme needs at least two characters, and the same
 * rule applies to a one-letter scheme here, so the prefix is not a candidate
 * for userinfo. The scan starts after the drive prefix. A drive-relative path
 * has no separator and cannot be told apart from a one-letter username, so it
 * is redacted.
 *
 * @param value Value without a scheme.
 *
 * @returns Value without the userinfo components.
 */
const stripSchemalessPathCredentials = (value: string): string => {
    if (!value.includes('@')) {
        return value;
    }

    const drivePrefixLength = WINDOWS_DRIVE_PREFIX_REGEXP.exec(value)?.[0].length ?? 0;
    const parts: string[] = [];
    let copiedIndex = 0;
    let offset = drivePrefixLength;

    while (offset < value.length) {
        let segmentEnd = offset;

        while (segmentEnd < value.length && value[segmentEnd] !== '/' && value[segmentEnd] !== '\\') {
            segmentEnd += 1;
        }

        const segment = value.slice(offset, segmentEnd);
        const pathEndIndex = segment.search(PATH_END_REGEXP);
        const pathSegment = pathEndIndex === -1 ? segment : segment.slice(0, pathEndIndex);
        const pathSegmentAtSignIndex = getSegmentAtSignIndex(pathSegment);

        if (pathSegmentAtSignIndex !== -1) {
            parts.push(value.slice(copiedIndex, offset));
            copiedIndex = offset + pathSegmentAtSignIndex + 1;

            if (pathEndIndex !== -1) {
                // The rest of this segment is the host, the query, or the
                // fragment. An at sign there is not a userinfo separator.
                parts.push(value.slice(copiedIndex));

                return parts.join('');
            }

            offset = segmentEnd + 1;
            continue;
        }

        if (pathEndIndex !== -1) {
            // The first `?` or `#` starts the query or the fragment, unless it
            // is part of a password before its at sign. A plain userinfo in
            // the path part is handled above, so this check covers only a
            // password that contains the character.
            const isPasswordCandidate = startsWithUserinfo(segment)
                || DIGIT_FIRST_USERINFO_REGEXP.test(segment);

            if (isPasswordCandidate) {
                const userinfoEnd = getUserinfoEnd(value, offset);

                if (userinfoEnd !== undefined) {
                    // The removed userinfo can span more than one segment when
                    // the password contains a separator. Continue at the host
                    // that follows it, so a later path segment is covered too.
                    parts.push(value.slice(copiedIndex, offset));
                    copiedIndex = userinfoEnd;
                    offset = userinfoEnd;
                    continue;
                }
            }

            // The query or the fragment starts here, so its data stays as it
            // is. The scan does not cross into the query even when a later
            // part of it looks like a path segment.
            parts.push(value.slice(copiedIndex));

            return parts.join('');
        }

        offset = segmentEnd + 1;
    }

    parts.push(value.slice(copiedIndex));

    return parts.join('');
};

/**
 * Removes the userinfo component from a value without a scheme.
 *
 * The value is parsed with the scheme-aware pass first, so a value with a
 * scheme or a protocol-relative prefix keeps the behavior of that pass. The
 * remaining scheme-less value is scanned with
 * {@link stripSchemalessPathCredentials}.
 *
 * @param value Value without a scheme.
 *
 * @returns Value without the userinfo components.
 */
const stripSchemalessValueCredentials = (value: string): string => {
    if (!value.includes('@')) {
        return value;
    }

    const strippedValue = stripUrlCredentialsWithScheme(value);

    if (strippedValue !== value) {
        return strippedValue;
    }

    if (SCHEME_WITH_SLASHES_REGEXP.test(value)) {
        return strippedValue;
    }

    return stripSchemalessPathCredentials(value);
};

/**
 * Removes credentials from a whitespace-separated token of a text.
 *
 * A directive can quote a URL, and the quotes belong to the directive rather
 * than to the URL, so they stay when the userinfo is removed.
 *
 * @param token Token of a text.
 *
 * @returns Token without credentials.
 */
const stripTokenCredentials = (token: string): string => {
    const openingQuote = /^["']/.exec(token)?.[0] ?? '';
    const closingQuote = openingQuote !== '' && token.length > 1 && token.endsWith(openingQuote)
        ? openingQuote
        : '';
    const value = token.slice(openingQuote.length, token.length - closingQuote.length);

    return `${openingQuote}${stripSchemalessValueCredentials(value)}${closingQuote}`;
};

/**
 * Matches a host after a scheme-less userinfo candidate, so a colon in prose,
 * for example `Error: something happened at user@example.org`, is not treated
 * as userinfo. A dotted host, `localhost`, a single-label host with a path,
 * query, or fragment, and a port or IPv6 literal are accepted.
 */
const HOST_LOOKAHEAD_SOURCE = String.raw`(?=[^\s/\\?#:]*[.:]|localhost(?:[/\\?#]|$)|[^\s/\\?#:.]+(?:[/\\?#]|$))`;

/**
 * Matches a scheme-less userinfo component whose password contains
 * whitespace, for example `user:pa ss@example.org/filter.txt`.
 *
 * The token-wise pass cannot see this form, because the colon and the at sign
 * are in different whitespace-separated tokens. This pass runs on the text
 * before the split.
 *
 * The match is conservative: the colon must be followed by a non-space
 * character, and the text after the at sign must look like a host, so a colon
 * in prose, for example `Error: something happened at user@example.org`, is
 * not treated as userinfo.
 *
 * A path prefix, for example `sub/`, `./`, or `/`, is captured and kept. A
 * value that starts with a scheme and two slashes does not match: the prefix
 * group can consume only the first slash, and the username cannot start with
 * the second one. This keeps a real URL's `name:value@` path or query intact.
 *
 * The username can contain an at sign, as in
 * `email@example.com:pa ss@example.org/filter.txt`. The last at sign separates
 * the userinfo from the host, so the whole `email@example.com:pa ss` part is
 * removed. The path prefix and the username exclude `?` and `#`, so the match
 * does not start in the path and cross into the query or the fragment.
 */
const SCHEMALESS_USERINFO_WITH_SPACE_REGEXP = new RegExp(
    String.raw`(?<![^\s"'(<])((?:/)?(?:[^/\\\s@?#]+/)*)([^\s/\\:?#]+):(?=\S)[^\s/\\]*(?:\s+[^\s/\\]*)+@`
    + HOST_LOOKAHEAD_SOURCE,
    'gi',
);

/**
 * Matches a scheme-less userinfo component whose password starts with
 * whitespace, for example `user: pa ss@example.org/filter.txt`.
 *
 * A colon followed by a space is also a common sentence shape, for example
 * `Error: contact admin@example.org`, so this pass runs only on a value that
 * the caller knows is a download source, never on arbitrary text.
 *
 * A path separator before the username is accepted, so a Windows path with
 * such a target, for example `C:\filters\user: pa ss@example.org\x.txt`, is
 * covered too. The username can contain an at sign, as in
 * `email@example.com: S3cretPwd@example.org/filter.txt`. The path prefix and
 * the username exclude `?` and `#`, so the match does not start in the path
 * and cross into the query or the fragment. A `?` or `#` in the password is
 * still covered, for example `user: pa#ss@example.org/filter.txt`.
 */
const SCHEMALESS_USERINFO_WITH_LEADING_SPACE_REGEXP = new RegExp(
    String.raw`(?<![^\s"'(</\\])((?:[/\\]?)(?:[^/\\\s@?#]+[/\\])*)([^\s/\\:?#]+):\s+[^\s/\\]*(?:\s+[^\s/\\]*)*@`
    + HOST_LOOKAHEAD_SOURCE,
    'gi',
);

/**
 * Matches a colon followed by whitespace, which the leading-space and the
 * space-in-password passes require.
 */
const COLON_WHITESPACE_REGEXP = /:\s/;

/**
 * Removes a scheme-less userinfo component whose password contains whitespace.
 *
 * @param text Text that may contain a scheme-less URL with credentials.
 *
 * @returns Text without the scheme-less userinfo components.
 */
const stripSchemalessUserinfo = (text: string): string => {
    // The pattern requires whitespace in the password, so a text without one
    // cannot match. The check also keeps a long path from being scanned by
    // the backtracking pattern.
    if (!WHITESPACE_REGEXP.test(text)) {
        return text;
    }

    return text.replace(SCHEMALESS_USERINFO_WITH_SPACE_REGEXP, '$1');
};

/**
 * Removes the userinfo component from every scheme-less value in a text.
 *
 * The scheme-aware pass runs first. The remaining text is split into tokens,
 * and each token is parsed with a placeholder scheme, so a path prefix stays
 * as it is. The whitespace, including line breaks, is kept.
 *
 * @param value Text that may contain scheme-less values with credentials.
 *
 * @returns Text without the userinfo components.
 */
const stripSchemalessTextCredentials = (value: string): string => stripSchemalessUserinfo(
    stripUrlCredentialsWithScheme(value),
)
    .split(/(\s+)/)
    .map((part) => (part.trim() === '' ? part : stripTokenCredentials(part)))
    .join('');

/**
 * Removes the userinfo component from every URL in a value.
 *
 * Use this function for log messages, error messages, and other display text.
 * It does not change the URL that the library uses for a request.
 *
 * By default, the function removes userinfo only from a URL that has a scheme
 * or starts with `//`. Set `isSchemaless` to `true` to remove userinfo from a
 * value without a scheme too. For example,
 * `stripUrlCredentials('user:pass@example.org/filter.txt', true)` returns
 * `example.org/filter.txt`, and
 * `stripUrlCredentials('sub/user:pass@example.org/filter.txt', true)` returns
 * `sub/example.org/filter.txt`.
 *
 * A value without a password separator, for example
 * `filters/user@example.txt`, stays unchanged. The username can contain an at
 * sign, for example `email@example.com:secret@example.org/filter.txt`, and the
 * last at sign is the separator. The default `false` keeps the behavior of
 * earlier versions.
 *
 * A rule is not a download source. In the scheme-less mode a token that
 * contains a `name:value@` segment is still treated as a credential, so a
 * `$replace` regex is shortened, for example
 * `||example.com^$replace=/foo:bar@baz/` becomes
 * `||example.com^$replace=/baz/`. Use the default mode for arbitrary text.
 * A password that starts with whitespace, for example
 * `user: pa ss@example.org/filter.txt`, is not redacted in arbitrary text: a
 * colon followed by a space is also an ordinary sentence shape. The library
 * handles such a value only when it is known to be a download source, for
 * example an `!#include` target.
 * For a value that the library resolved for a download, pass it as `knownUrl`
 * to {@link redactErrorCredentials}.
 *
 * @param value Value that may contain URLs with a username and a password.
 * @param isSchemaless Whether to remove userinfo from a scheme-less value.
 * Defaults to `false`.
 *
 * @returns Value without the userinfo components.
 */
export const stripUrlCredentials = (value: string, isSchemaless = false): string => {
    if (!isSchemaless) {
        return stripUrlCredentialsWithScheme(value);
    }

    return stripSchemalessTextCredentials(value);
};

/**
 * Matches the scheme and the authority of a URL, up to its path.
 *
 * A scheme can be followed by one or more slashes or backslashes, and the
 * authority ends at the first slash, backslash, question mark, or hash sign.
 * A protocol-relative prefix has exactly two slashes or backslashes, so an
 * extra slash belongs to the path.
 *
 * Optional leading whitespace is part of the match, so the path scan still
 * runs for a value that starts with it.
 */
const URL_AUTHORITY_REGEXP = /^\s*(?:[a-z][a-z0-9+.-]*:[/\\]+|[/\\]{2})[^/\\?#]*/i;

/**
 * Removes the userinfo component from a URL or a path that the caller knows is
 * a download source.
 *
 * This function is part of the public API and is exported from both the
 * package root and the browser entry point, so a consumer that sanitizes a
 * resolved download source does not need a local copy. It is also the
 * function that {@link redactErrorCredentials} uses for a known URL.
 *
 * {@link stripUrlCredentials} does not scan the path of an absolute URL, so a
 * `name:value@` segment in a path, for example
 * `https://example.org/dir/user:pass@example.net/missing.txt`, stays as it is
 * in that function. This function scans the authority and the path that
 * precede the query or the fragment. Such a value is a resolved `!#include`
 * target when the filter has a URL origin: the resolver appends the raw target
 * to the directory URL, and the download error message then contains the
 * segment in its path.
 *
 * The last at sign of a path segment is the userinfo separator, so a Basic-auth
 * username can contain an at sign, for example
 * `https://example.org/dir/user@name:pass@example.net/missing.txt`. The
 * function removes the userinfo from every path segment and from the
 * authority. The path scan reads each segment once, so a long path with many
 * separators stays fast. The scheme-aware pass rejects a prefix before the
 * greedy userinfo scan when the prefix cannot have a credential form. A prefix
 * that still needs the greedy scan reads the rest of the token, so a value
 * that repeats such a prefix is quadratic, for example `http:a:1?@` repeated.
 * The growth tests in `test/common/url.test.ts` pin the shapes that stay
 * linear.
 *
 * A scheme can be followed by one or more slashes or backslashes, including
 * `https:/` and `https:\`. Optional leading whitespace stays as it is, and the
 * path scan still runs after it.
 *
 * Use this function only for a value that the library itself resolved for a
 * download. The display text of an arbitrary rule must stay unchanged, because
 * a rule can contain a `name:value@` segment that is not a credential, for
 * example `||example.com^$replace=/foo:bar@baz/`.
 *
 * A password that starts with whitespace, for example
 * `user: pa ss@example.org/filter.txt`, is redacted here too. A colon followed
 * by a space is also an ordinary sentence shape, so the text pass cannot
 * redact it without shortening prose; it is safe only for a value that is
 * known to be a download source.
 *
 * A `name:value@` segment in the query or the fragment stays as it is, for
 * example `https://example.org/?q=user:pass@`. A password whose space is not
 * directly after the colon makes the segment ambiguous with query data, so a
 * scheme-less value can still be shortened there.
 *
 * @param value URL or path that the caller knows is a download source.
 *
 * @returns Value without the userinfo components.
 */
export const stripKnownUrlCredentials = (value: string): string => {
    // The leading-space pass can see the whole value, but it must not start
    // in the path and cross into the query or the fragment: a `?` or `#` is
    // excluded from the pattern's path prefix and username. A match that
    // starts in the query after a path separator is skipped by its offset. The
    // pattern requires whitespace after a colon, so a value without one cannot
    // match. The check also keeps a long path from being scanned by the
    // backtracking pattern.
    const pathEndIndex = value.search(PATH_END_REGEXP);
    const valueToStrip = COLON_WHITESPACE_REGEXP.test(value)
        ? value.replace(
            SCHEMALESS_USERINFO_WITH_LEADING_SPACE_REGEXP,
            (match: string, prefix: string, _username: string, matchIndex: number) => (
                pathEndIndex !== -1 && matchIndex > pathEndIndex ? match : prefix
            ),
        )
        : value;
    const strippedValue = stripUrlCredentials(valueToStrip, true);

    if (!strippedValue.includes('@')) {
        return strippedValue;
    }

    const authority = URL_AUTHORITY_REGEXP.exec(strippedValue)?.[0];

    if (authority === undefined) {
        return strippedValue;
    }

    const remainder = strippedValue.slice(authority.length);
    const pathEnd = remainder.search(/[?#]/);
    const pathname = pathEnd === -1 ? remainder : remainder.slice(0, pathEnd);
    const suffix = pathEnd === -1 ? '' : remainder.slice(pathEnd);
    const strippedPathname = stripUrlCredentials(pathname, true);

    if (strippedPathname === pathname) {
        return strippedValue;
    }

    return `${authority}${strippedPathname}${suffix}`;
};

/**
 * Matches a character that ends the authority of a URL.
 */
const AUTHORITY_END_REGEXP = /[/\\?#]/;

/**
 * Removes the userinfo component from every URL in a text.
 *
 * The function is conservative. When a URL is followed by text that contains
 * an at sign, the text can belong to a malformed password that contains
 * whitespace, so the text is redacted together with the URL. Library-generated
 * messages pass the known URL separately, so their text is not shortened.
 *
 * @param text Text that may contain URLs with credentials.
 *
 * @returns Text without the userinfo components.
 */
export const redactUrlCredentials = (text: string): string => {
    if (!text.includes('@')) {
        return text;
    }

    const redactMatch = (
        match: string,
        prefix: string,
        userinfo: string,
        offset: number,
        textWithUrl: string,
    ): string => {
        // A non-special scheme without slashes is an opaque URL with no
        // authority, so it cannot contain credentials. `file:` is opaque for
        // this check too, because the parser reads no credentials there.
        if (isOpaqueSchemeWithoutSlashes(prefix)) {
            return match;
        }

        if (!AMBIGUOUS_USERINFO_REGEXP.test(userinfo)) {
            return prefix;
        }

        // A colon directly before `?` or `#` is malformed userinfo. The WHATWG
        // parser treats this form as a host with an empty port and a query or
        // a fragment, so it cannot detect the credentials. The same form can
        // belong to a valid URL with an empty port, for example
        // `http://example.org:?token=a@b`, so the redaction can shorten such a
        // URL. A leak is worse than a wrong host in arbitrary text, so the
        // redaction stays conservative here. The parser uses the dot rule in
        // {@link isMalformedUserinfoForm} to keep the request target correct.
        if (MALFORMED_USERINFO_REGEXP.test(userinfo)) {
            return prefix;
        }

        const candidate = getUrlCandidate(textWithUrl, offset);
        const parsedUrl = tryParseUrl(candidate);

        // A malformed URL cannot be parsed, so the whole ambiguous userinfo
        // candidate is a malformed userinfo component.
        if (parsedUrl === undefined) {
            return prefix;
        }

        // The WHATWG parser accepts the candidate URL but finds no
        // credentials. The at sign is in the query, the fragment or the
        // following text. However, a whitespace-separated candidate can also
        // be the first word of a password, for example
        // `https://user:123 secret@example.org`, and the newline-free text
        // after it belongs to the password. The candidate can end at a port,
        // and `new URL()` hides a port that is the default port of the scheme,
        // for example `https://user:443 secret@example.org`. Redacting is the
        // leak-safe choice for every whitespace-separated candidate.
        if (parsedUrl.username === '' && parsedUrl.password === '') {
            return WHITESPACE_REGEXP.test(userinfo) ? prefix : match;
        }

        // Whitespace can be part of a password in a malformed URL, and the
        // candidate up to the whitespace is a valid URL with credentials, so
        // the text after the whitespace can belong either to the password or
        // to the following prose. Redacting the whole match is the only
        // leak-safe choice.
        if (WHITESPACE_REGEXP.test(userinfo)) {
            return prefix;
        }

        // In a valid URL the authority ends at the first `?` or `#`, so only
        // the userinfo component of the authority is removed, not the query or
        // fragment that follows it.
        const authority = candidate.slice(prefix.length);
        const authorityEnd = authority.search(AUTHORITY_END_REGEXP);
        const authorityText = authorityEnd === -1
            ? authority
            : authority.slice(0, authorityEnd);
        const atSignIndex = authorityText.lastIndexOf('@');

        return `${prefix}${match.slice(prefix.length + atSignIndex + 1)}`;
    };

    return text
        .replace(URL_WITH_COLON_USERINFO_REGEXP, redactMatch)
        .replace(URL_WITH_USERINFO_REGEXP, redactMatch);
};

/**
 * Replacement for a URL or a path that contains a URL: the original value and
 * the value without the userinfo component.
 */
export type KnownUrlReplacement = readonly [value: string, sanitizedValue: string];

/**
 * Returns the known URL replacements for a string or a replacement list.
 *
 * @param knownUrl Known URL or replacement list.
 *
 * @returns Replacement list.
 */
const getKnownUrlReplacements = (
    knownUrl?: string | readonly KnownUrlReplacement[],
): readonly KnownUrlReplacement[] => {
    if (knownUrl === undefined) {
        return [];
    }

    if (typeof knownUrl === 'string') {
        return [[knownUrl, stripKnownUrlCredentials(knownUrl)]];
    }

    return knownUrl;
};

/**
 * Removes the credentials from a known URL value in a text and from the other
 * URL forms in the text.
 *
 * The generic {@link redactUrlCredentials} does not accept some characters in
 * the userinfo, for example quotes, so a known URL is replaced first.
 *
 * @param text Text to redact.
 * @param knownUrl URL that can contain any character in the userinfo, or a
 * list of replacements for a path that contains the URL.
 *
 * @returns Redacted text.
 */
export const redactKnownUrlText = (
    text: string,
    knownUrl?: string | readonly KnownUrlReplacement[],
): string => {
    const replacements = getKnownUrlReplacements(knownUrl)
        .filter(([value, sanitizedValue]) => value !== '' && value !== sanitizedValue)
        .sort(([firstValue], [secondValue]) => secondValue.length - firstValue.length);

    const textWithSanitizedUrls = replacements.reduce(
        (result, [value, sanitizedValue]) => result.split(value).join(sanitizedValue),
        text,
    );

    return redactUrlCredentials(textWithSanitizedUrls);
};

/**
 * Sets a property of an object to a new value.
 *
 * The function first tries a normal assignment. If the property does not allow
 * it, for example the read-only `message` of a `DOMException`, the function
 * defines an own property with the new value.
 *
 * @param object Object to change.
 * @param property Property name.
 * @param value New value.
 *
 * @returns `true` if the property has the new value.
 */
const setObjectProperty = (object: object, property: string, value: unknown): boolean => {
    try {
        if (Reflect.set(object, property, value)) {
            return true;
        }
    } catch {
        // A read-only property can reject an assignment, define it below.
    }

    try {
        Object.defineProperty(object, property, {
            value,
            configurable: true,
            writable: true,
        });

        return true;
    } catch {
        return false;
    }
};

/**
 * Removes credentials from all own enumerable properties of an object.
 *
 * The default error printer shows these properties, so the `path` and `dest`
 * properties of an `fs` error must not keep the userinfo component. A plain
 * object or an array in a cause chain is walked the same way.
 *
 * @param object Object to change.
 * @param getRedactedValue Returns the redacted value of a property.
 *
 * @returns `true` if all properties are redacted.
 */
const redactObjectProperties = (
    object: object,
    getRedactedValue: (value: unknown) => unknown,
): boolean => {
    let isRedacted = true;

    Object.keys(object).forEach((property) => {
        const value = (object as Record<string, unknown>)[property];
        const redactedValue = getRedactedValue(value);

        if (redactedValue !== value && !setObjectProperty(object, property, redactedValue)) {
            isRedacted = false;
        }
    });

    return isRedacted;
};

/**
 * Creates a copy of an object with redacted own enumerable properties.
 *
 * The function is used when the properties of the original object cannot be
 * changed. Nested plain objects and arrays are copied too.
 *
 * @param object Original object.
 * @param getRedactedValue Returns the redacted value of a property.
 * @param seen Map of the objects that are already processed to their redacted
 * value, used to stop on cycles and reuse a redacted copy.
 *
 * @returns Copy with the redacted text.
 */
const createRedactedObject = (
    object: object,
    getRedactedValue: (value: unknown) => unknown,
    seen?: WeakMap<object, unknown>,
): object => {
    const redactedObject = (Array.isArray(object) ? [] : {}) as Record<string, unknown>;

    // Register the copy before the properties are filled, so a reference back
    // to the original object in a cycle points to the copy.
    seen?.set(object, redactedObject);

    Object.keys(object).forEach((property) => {
        const value = (object as Record<string, unknown>)[property];
        redactedObject[property] = getRedactedValue(value);
    });

    return redactedObject;
};

/**
 * Checks if a value is a plain object, for example an object literal from a
 * request config, rather than a class instance such as a `Buffer`.
 *
 * @param value Value to check.
 *
 * @returns `true` if the value is a plain object.
 */
const isPlainObject = (value: object): boolean => {
    const prototype = Object.getPrototypeOf(value);

    return prototype === Object.prototype || prototype === null;
};

/**
 * Checks if a nested value should be redacted recursively.
 *
 * Only arrays, errors, and plain objects are walked. Other objects, for example
 * a `Buffer` or a `Map`, do not expose their data as own enumerable string
 * properties, so walking them would be wasteful or would not redact anything.
 *
 * @param value Value to check.
 *
 * @returns `true` if the value should be redacted recursively.
 */
const isRedactableObject = (value: unknown): value is object => typeof value === 'object'
    && value !== null
    && (value instanceof Error || Array.isArray(value) || isPlainObject(value));

/**
 * Creates an error with a redacted message and stack.
 *
 * The function is used when the properties of the original error cannot be
 * changed, for example for a frozen error.
 *
 * @param error Original error.
 * @param message Redacted message.
 * @param stack Redacted stack.
 *
 * @returns New `AggregateError` or `Error` with the redacted text.
 */
const createRedactedError = (error: Error, message: string, stack: string | undefined): Error => {
    const redactedError = error instanceof AggregateError
        ? new AggregateError([], message)
        : new Error(message);

    redactedError.name = error.name;

    if (stack !== undefined) {
        redactedError.stack = stack;
    }

    return redactedError;
};

/**
 * Removes the userinfo components from an error and returns the redacted
 * value.
 *
 * @param error Error or other value to redact.
 * @param seen Map of the objects that are already processed to their redacted
 * value, used to stop on cycles and reuse a redacted copy.
 * @param knownUrl URL that can contain any character in the userinfo, or a
 * list of replacements for a path that contains the URL.
 *
 * @returns The same value, or a redacted copy if it cannot be changed in
 * place.
 */
const redactErrorCredentialsInternal = (
    error: unknown,
    seen: WeakMap<object, unknown>,
    knownUrl?: string | readonly KnownUrlReplacement[],
): unknown => {
    if (typeof error === 'string') {
        return redactKnownUrlText(error, knownUrl);
    }

    if (typeof error !== 'object' || error === null) {
        return error;
    }

    if (seen.has(error)) {
        return seen.get(error);
    }
    seen.set(error, error);

    // A nested plain object or an array is redacted recursively with the same
    // map, so a cause such as `{ config: { url } }` is covered too.
    const getRedactedValue = (value: unknown): unknown => {
        if (typeof value === 'string') {
            return redactKnownUrlText(value, knownUrl);
        }

        if (isRedactableObject(value)) {
            return redactErrorCredentialsInternal(value, seen, knownUrl);
        }

        return value;
    };

    if (!(error instanceof Error)) {
        if (redactObjectProperties(error, getRedactedValue)) {
            return error;
        }

        return createRedactedObject(error, getRedactedValue, seen);
    }

    const message = redactKnownUrlText(error.message, knownUrl);
    const stack = typeof error.stack === 'string'
        ? redactKnownUrlText(error.stack, knownUrl)
        : error.stack;

    const isMessageRedacted = message === error.message
        || setObjectProperty(error, 'message', message);
    const isStackRedacted = stack === error.stack
        || (typeof stack === 'string' && setObjectProperty(error, 'stack', stack));

    let redactedError = error;

    if (!isMessageRedacted || !isStackRedacted || !redactObjectProperties(error, getRedactedValue)) {
        redactedError = createRedactedError(error, message, typeof stack === 'string' ? stack : undefined);
        seen.set(error, redactedError);
    }

    const { cause } = error;
    if (cause !== undefined) {
        const redactedCause = redactErrorCredentialsInternal(cause, seen, knownUrl);

        if (
            (redactedError !== error || redactedCause !== cause)
            && !setObjectProperty(redactedError, 'cause', redactedCause)
        ) {
            redactedError = createRedactedError(error, message, typeof stack === 'string' ? stack : undefined);
            seen.set(error, redactedError);
            setObjectProperty(redactedError, 'cause', redactedCause);
        }
    }

    if (error instanceof AggregateError) {
        const redactedErrors = error.errors.map(
            (nestedError) => redactErrorCredentialsInternal(nestedError, seen, knownUrl),
        );

        setObjectProperty(redactedError, 'errors', redactedErrors);
    }

    return redactedError;
};

/**
 * Removes the userinfo components from the message and the stack of an error,
 * from its own enumerable string properties, and from the whole chain of its
 * causes and nested errors.
 *
 * A string, a plain object, or an array in the chain is redacted too, including
 * the objects nested in them. The function changes the objects in place, so
 * their identity, type and additional properties are kept. If a property
 * cannot be changed, the function returns a new object with the redacted text
 * instead.
 *
 * @param error Error or other value to redact.
 * @param knownUrl URL whose userinfo can contain a character that the generic
 * redaction does not accept, for example a space or a quote, or a list of
 * `[value, sanitizedValue]` replacements for a value that contains the URL,
 * for example a local path.
 *
 * @returns The same value, or a redacted copy if it cannot be changed in
 * place.
 */
export const redactErrorCredentials = (
    error: unknown,
    knownUrl?: string | readonly KnownUrlReplacement[],
): unknown => redactErrorCredentialsInternal(error, new WeakMap(), knownUrl);
