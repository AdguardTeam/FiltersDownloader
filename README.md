# @adguard/filters-downloader

A library that downloads filter list source files by resolving
preprocessor directives. It handles conditional compilation, file inclusion,
checksum validation, and differential (patch-based) filter updates. The library
works in both Node.js and browser environments.

> **Note:** This package is developed in
> [AdGuardSoftwareLimited/ext-filters-downloader](https://github.com/AdGuardSoftwareLimited/ext-filters-downloader).
> The [AdguardTeam/FiltersDownloader](https://github.com/AdguardTeam/FiltersDownloader)
> repository is a public mirror.

## Table of Contents

- [Overview](#overview)
- [Installation](#installation)
    - [Importing](#importing)
- [Key Concepts](#key-concepts)
    - [Condition constants](#condition-constants-definedexpressions)
    - [Preprocessor directives](#preprocessor-directives)
    - [Checksums](#checksums)
    - [Differential updates](#differential-updates)
- [Logging](#logging)
- [API Reference](#api-reference)
    - [`download()`](#downloadurl-definedexpressions-options)
    - [`downloadWithRaw()`](#downloadwithrawurl-options)
    - [`compile()`](#compilerules-filterorigin-definedexpressions)
    - [`resolveConditions()`](#resolveconditionsrules-definedexpressions)
    - [`resolveIncludes()`](#resolveincludesrules-filterorigin-definedexpressions)
    - [`getFilterUrlOrigin()`](#getfilterurloriginurl)
    - [`stripUrlCredentials()`](#stripurlcredentialsvalue-isschemaless)
    - [`stripKnownUrlCredentials()`](#stripknownurlcredentialsvalue)
    - [`redactErrorCredentials()`](#redacterrorcredentialserror-knownurl)
    - [`resolveIncludePath()`](#resolveincludepathincludepath-filterorigin)
- [Documentation](#documentation)
- [Projects using FiltersDownloader](#projects-using-filtersdownloader)

## Overview

Filter lists used by ad blockers are often composed of multiple source files
and contain platform-specific rules gated behind preprocessor directives. This
library takes a filter URL (or an array of rules) and produces a flat,
ready-to-use list of rules by:

- **Resolving `!#include` directives** — fetches and inlines referenced files
- **Resolving `!#if`/`!#else`/`!#endif` directives** — includes or excludes rule
  blocks based on caller-provided condition constants
- **Validating checksums** — optionally verifies the MD5 checksum embedded in
  the filter header
- **Applying differential updates** — when a previously downloaded raw filter is
  supplied, attempts to update it via a binary patch instead of a full
  re-download

## Installation

```bash
pnpm add @adguard/filters-downloader
# or
npm install @adguard/filters-downloader
# or
yarn add @adguard/filters-downloader
```

### Importing

**Node.js (CommonJS / ESM):**

```js
import { FiltersDownloader } from '@adguard/filters-downloader';
```

**Browser (ESM):**

```js
import { FiltersDownloader } from '@adguard/filters-downloader/browser';
```

## Key Concepts

### Condition constants (`DefinedExpressions`)

When compiling a filter, you pass a `DefinedExpressions` object that declares
which platform constants are `true` for the current ad blocker. The library
evaluates `!#if` expressions against these constants and includes only the rules
that apply to your platform.

Recognized constants:

| Constant                   | Description                         |
| -------------------------- | ----------------------------------- |
| `adguard`                  | AdGuard product (any)               |
| `adguard_ext_chromium`     | AdGuard for Chromium-based browsers |
| `adguard_ext_chromium_mv3` | AdGuard for Chromium MV3            |
| `adguard_ext_firefox`      | AdGuard for Firefox                 |
| `adguard_ext_edge`         | AdGuard for Edge                    |
| `adguard_ext_safari`       | AdGuard for Safari                  |
| `adguard_ext_opera`        | AdGuard for Opera                   |
| `adguard_ext_android_cb`   | AdGuard for Android Content Blocker |

Any constant not present in the `DefinedExpressions` object is treated as
`false`. See the [AdGuard conditions directive docs][conditions-directive] for
the full list of recognized constants.

[conditions-directive]: https://adguard.com/kb/general/ad-filtering/create-own-filters/#conditions-directive

### Preprocessor directives

#### Conditional blocks

```adblock
!#if (adguard && !adguard_ext_safari)
||example.org^$third-party
!#endif
```

```adblock
!#if adguard_ext_firefox
!#include https://example.org/path/firefox-rules.txt
!#else
!#include https://example.org/path/other-rules.txt
!#endif
```

- `!#if` / `!#else` / `!#endif` delimit conditional blocks.
- Conditions support `&&`, `||`, `!`, and parentheses.
- Both operands of `&&` and `||` must be non-empty. An empty operand makes the
  `!#if` condition invalid, for example `!#if adguard ||`.
- Only the block whose condition evaluates to `true` is included in the output.

#### File inclusion

```adblock
!
! Valid (same origin, absolute URL):
!#include https://example.org/path/includedfile.txt
!
! Valid (relative to the directory of the file that contains the directive):
!#include includedfile.txt
!#include subdirectory/includedfile.txt
!
! Valid (root-absolute path inside that directory):
!#include /includedfile.txt
!
! Ignored (outside the directory of the file that contains the directive):
!#include ../path2/includedfile.txt
!
! Invalid (different origin — rejected):
!#include https://example.com/path/includedfile.txt
!
! Invalid (scheme-less userinfo — rejected):
!#include user:pass@example.org/path/includedfile.txt
!#include email@example.com:secret@example.org/path/includedfile.txt
```

`!#include` fetches the referenced file and splices its rules into the output at
that position. Included files may themselves contain directives. A relative path
resolves against the directory of the file that contains the directive.

A path that starts with `/` is root-absolute. The library ignores the leading
slash, so the path resolves inside the directory of the file that contains the
directive. This is the same for remote and local sources and matches the
behavior of uBO and previous versions.

A relative or root-absolute include must stay inside that directory. The
library ignores an include that points outside this directory, including a path
that escapes it with `..`, a percent-encoded dot segment, or an encoded path
separator. The library does not fetch the file and the rest of the filter still
compiles.

An absolute `file:` URL in a filter that is loaded from a `file:` URL or a
Windows path follows the same rule. The library decodes and normalizes the
path, resolves it inside the containing directory, and ignores a target outside
that directory without a request. In a filter that is loaded from another
source, the library ignores an absolute `file:` target and does not request it.

An absolute URL from the same origin is allowed from any directory. An absolute
URL from a different origin is rejected, except for a `file:` target, which the
library ignores as described above.

A scheme-less target whose first path segment has the `userinfo@host` shape,
for example `user:pass@example.org/filter.txt`, is invalid. The username can
contain an at sign, for example
`email@example.com:secret@example.org/filter.txt`, and the last at sign
separates the userinfo component from the host. The library rejects the target
with an error before it reads a file or makes a request. The error hides the
username and the password. A colon that follows the first `?` or `#` is not a
userinfo separator, so `file@2x.txt?u=a:b@c` stays a path. A password can
contain `?` or `#`, so a colon before the last at sign is still userinfo, for
example `email@example.com:2024#Secret1@example.org/filter.txt` is rejected and
redacted. Both `/` and `\` separate path segments here. A colon in a later path
segment is not userinfo, so `sub/file:name@2x.txt` stays a path. An at sign
without a userinfo colon also stays a path, for example `file@2x.txt`. An
absolute Windows path stays a path, for example `C:\filters\include.txt`, and
the same target is ignored for a URL origin. A drive-relative path such as
`C:file@2x.txt` is rejected because it has the userinfo shape.

`!#include` directives are fetched one at a time in filter order. If an include
fails, the library rejects and does not fetch the includes after it.

### Checksums

A filter file may embed an MD5 checksum in its header (e.g.
`! Checksum: <base64-md5>`). When `validateChecksum: true` is passed, the
library verifies the checksum after downloading. Use `validateChecksumStrict:
true` to treat a missing checksum as an error.

### Differential updates

`downloadWithRaw` keeps the raw (uncompiled) filter text alongside the compiled
output. On subsequent calls, passing the previously stored `rawFilter` lets the
library apply a binary patch (if the server provides one) instead of downloading
the entire filter again, reducing bandwidth usage.

For a source URL that contains credentials, the library always downloads the
full filter. Only the Node.js build supports such URLs.

Error messages redact the userinfo component of a URL. The redaction also
applies to a value without a scheme, for example an `!#include` target such as
`user:pass@example.org/include.txt` or a local path that contains such a value,
so the credentials do not appear in an `!#include` or local file error.

## Logging

The library is silent by default. It writes nothing to the console and never
falls back to `console`. Pass a `logger` to receive messages:

```ts
import type { FiltersDownloaderLogger } from '@adguard/filters-downloader';

const logger: FiltersDownloaderLogger = {
    debug: (message) => myLogger.debug(message),
    info: (message) => myLogger.info(message),
    warn: (message) => myLogger.warn(message),
    error: (message) => myLogger.error(message),
};

await FiltersDownloader.downloadWithRaw(url, { rawFilter, logger });
```

All four methods are optional. A missing method drops the message. The
library redacts the userinfo component of every URL in a message. The
`FiltersDownloaderLogger` type is exported from both entry points.

`download()` reports an empty top-level response through `error`.
`downloadWithRaw()` reports patch fallbacks through `debug`.

The `verbose` option is deprecated. The library ignores it and writes
nothing to the console. Use the `logger` option instead.

## API Reference

All methods are on the `FiltersDownloader` object. The package also exports
helpers for display text, error redaction, and `!#include` path resolution.

### `download(url, definedExpressions?, options?)`

Downloads a filter from `url`, resolves all directives, and returns the compiled
rules as a `string[]`.

```ts
const rules: string[] = await FiltersDownloader.download(
    'https://example.org/filter.txt',
    { adguard: true, adguard_ext_firefox: true },
);
```

**Options** (`LegacyDownloadOptions`):

| Option                   | Type                      | Default     | Description                                       |
| ------------------------ | ------------------------- | ----------- | ------------------------------------------------- |
| `validateChecksum`       | `boolean`                 | `false`     | Verify the embedded MD5 checksum                  |
| `validateChecksumStrict` | `boolean`                 | `false`     | Error if no checksum is present                   |
| `allowEmptyResponse`     | `boolean`                 | `false`     | Allow downloading an empty filter file            |
| `logger`                 | `FiltersDownloaderLogger` | `undefined` | Consumer logger; the library is silent without it |

By default an empty top-level response throws `'Response is empty'`. Included
files may be empty regardless of this option.

---

### `downloadWithRaw(url, options)`

Downloads a filter and returns both the compiled rules and the raw (uncompiled)
filter text. On subsequent calls, supply the stored `rawFilter` so the library
can apply a differential patch instead of a full re-download.

```ts
// First download — no previous raw filter
const { filter, rawFilter } = await FiltersDownloader.downloadWithRaw(
    'https://example.org/filter.txt',
    { definedExpressions: { adguard: true } },
);

// Store rawFilter and use it next time
const { filter: updated, rawFilter: newRaw, isPatchUpdateFailed } =
    await FiltersDownloader.downloadWithRaw(
        'https://example.org/filter.txt',
        {
            rawFilter,           // previously stored raw filter
            definedExpressions: { adguard: true },
        },
    );
```

**Returns** (`DownloadResult`):

| Field                 | Type                   | Description                                                                    |
| --------------------- | ---------------------- | ------------------------------------------------------------------------------ |
| `filter`              | `string[]`             | Compiled rules                                                                 |
| `rawFilter`           | `string`               | Raw filter text before directive resolution                                    |
| `isPatchUpdateFailed` | `boolean \| undefined` | `true` if a patch was attempted but failed (full re-download was used instead) |
| `headers`             | `object \| undefined`  | HTTP response headers from the filter download (see below)                     |

`headers` shape:

| Field          | Type                  | Description                                           |
| -------------- | --------------------- | ----------------------------------------------------- |
| `lastModified` | `string \| undefined` | The value of the `Last-Modified` HTTP response header |

> **Note:** `headers.lastModified` can be used as a fallback update timestamp
> when filter metadata does not contain a `TimeUpdated` field.

**Options** (`DownloadWithRawOptions`):

| Option                   | Type                      | Default     | Description                                       |
| ------------------------ | ------------------------- | ----------- | ------------------------------------------------- |
| `force`                  | `boolean`                 | `false`     | Skip patch attempt and force a full re-download   |
| `rawFilter`              | `string`                  | `undefined` | Previously stored raw filter to diff against      |
| `definedExpressions`     | `DefinedExpressions`      | `undefined` | Condition constants for directive resolution      |
| `validateChecksum`       | `boolean`                 | `false`     | Verify the embedded MD5 checksum                  |
| `validateChecksumStrict` | `boolean`                 | `false`     | Error if no checksum is present                   |
| `allowEmptyResponse`     | `boolean`                 | `false`     | Allow an empty filter response                    |
| `logger`                 | `FiltersDownloaderLogger` | `undefined` | Consumer logger; the library is silent without it |
| `verbose`                | `boolean`                 | `false`     | Deprecated and ignored; use `logger` instead      |

---

### `compile(rules, filterOrigin?, definedExpressions?)`

Resolves all directives in an already-fetched `string[]` of rules. Useful when
you have the raw lines in memory and do not need an HTTP download.

```ts
const rawRules = [
    '!#if adguard_ext_firefox',
    '||firefox-only.example.org^',
    '!#endif',
    '||example.org^',
];

const compiled: string[] = await FiltersDownloader.compile(
    rawRules,
    'https://example.org', // directory for relative !#include paths
    { adguard_ext_firefox: true },
);
// → ['||firefox-only.example.org^', '||example.org^']
```

---

### `resolveConditions(rules, definedExpressions?)`

Evaluates `!#if` / `!#else` / `!#endif` directives and returns a new `string[]`
with non-matching blocks removed. Does **not** fetch `!#include` references.

```ts
const filtered = FiltersDownloader.resolveConditions(rules, { adguard: true });
```

---

### `resolveIncludes(rules, filterOrigin?, definedExpressions?)`

Fetches and inlines `!#include` references in filter order, stopping at the
first failure. Does **not** evaluate `!#if` conditions in `rules`; conditions
inside the included files are resolved.

```ts
const expanded = await FiltersDownloader.resolveIncludes(
    rules,
    'https://example.org', // directory for relative !#include paths
    { adguard: true },
);
```

---

### `getFilterUrlOrigin(url)`

Returns the base directory URL of `url`, dropping only the final path
separator. For a URL source the directory is parsed by the URL parser, so a URL
without a path keeps its host and a query or fragment is dropped. For a local
path the result is everything before the last `/`, or before the last `\` for a
Windows path; a `\` in a POSIX name is data. A value with a scheme but no `//`,
for example `http:example.org/filter.txt`, is a local path, as it is for the
downloader. Used internally to resolve relative `!#include` paths.

```ts
FiltersDownloader.getFilterUrlOrigin('https://example.org/path/filter.txt');
// → 'https://example.org/path'
```

---

### `stripUrlCredentials(value, isSchemaless?)`

Removes the userinfo component from every URL in `value`, including the
password. Use this function for log messages, error messages, and other display
text. It does not change the URL that the library uses for a request.

```ts
import { stripUrlCredentials } from '@adguard/filters-downloader';

stripUrlCredentials('https://user:password@example.org/filter.txt');
// → 'https://example.org/filter.txt'

stripUrlCredentials('https://user:pa#ss@example.org/filter.txt');
// → 'https://example.org/filter.txt'
```

By default, the function removes userinfo only from a URL that has a scheme or
starts with `//`. Set `isSchemaless` to `true` to remove userinfo from a value
without a scheme too, for example an external `!#include` target or a path with
a userinfo component:

```ts
stripUrlCredentials('user:pass@example.org/filter.txt', true);
// → 'example.org/filter.txt'

stripUrlCredentials('sub/user:pass@example.org/filter.txt', true);
// → 'sub/example.org/filter.txt'
```

In the scheme-less mode the function removes userinfo from every path segment,
not only the first one, and the last at sign of a segment is the separator, so
a username can contain an at sign. For example,
`sub/user@name:pass@example.org/x` becomes `sub/example.org/x`.

A value without a password separator, for example
`filters/user@example.txt`, stays unchanged. So does an absolute Windows drive
path, for example `C:\filters\user@example.txt`. A drive-relative path such as
`C:file@2x.txt` cannot be told apart from a one-letter username, so it is
redacted. The default is `false`, so existing calls keep the same behavior.

A rule is not a download source. In the scheme-less mode a token that contains
a `name:value@` segment is still treated as a credential, so a `$replace`
regex is shortened, for example `||example.com^$replace=/foo:bar@baz/` becomes
`||example.com^$replace=/baz/`. Use the default mode for arbitrary text.

The function accepts a whole message and removes the userinfo from every URL
in it. It also removes malformed credentials that the WHATWG URL parser does
not detect, for example a password that contains `?` or `#`, including when
the host is a single label followed by a query, a fragment, or the end of the
value.

The function keeps a valid URL with a port and an at sign in the query or
fragment unchanged when the host has a dot or is an IPv6 literal. A valid URL
whose host is `localhost`, or whose single-label host has an empty or numeric
port and an at sign in the query or fragment with no path after the port, for
example `https://localhost:8080#contact@example.org` and
`https://fileserver:8080#x@example.org`, is read as credentials, because a
leak is worse than a wrong host in display text. A path after the port keeps
the value unchanged: the digit-first form needs the port and the query or
fragment to follow the URL prefix directly, so
`https://myhost:8080/path?email=user@example.com` stays as is. In the digit-first form the
redaction keeps a path, query, or fragment that follows the host and otherwise
ends at the last at sign in the URL token, so a password that itself contains
an at sign is removed too. When no host remains after the last at sign, the
value loses its host as well: `https://admin:2024#Se@cret@` becomes
`https://`. Text after the URL stays unless an at sign follows
it: the text between the URL and that at sign can belong to a password, so the
redaction removes it together with the at sign. For example,
`https://admin:2024#Secret1@example.org?a@b` becomes
`https://example.org?a@b`, `https://fileserver:8080?x@example.org&y@z`
becomes `https://z`, and
`Read https://admin:2024#Secret1@ and user@example.com now` becomes
`Read https://example.com now`. When a statement continues after a quoted URL,
the removed text can include the closing quote:
`Failed to request 'https://a:1#b' for admin@example.org` becomes
`Failed to request 'https://example.org`. A password
whose username contains a dot still cannot be told from a dotted host with a
port, so such a value stays unchanged. The function also keeps rule syntax
after `//` unchanged, for example `//scriptlet(...)` and `//*[@id="x"]`.

The browser entry point exports the same function:

```ts
import { stripUrlCredentials } from '@adguard/filters-downloader/browser';
```

> **Note:** Use the original URL for requests. The helper is for display only.

---

### `stripKnownUrlCredentials(value)`

Removes the userinfo component from a URL or a path that the caller knows is a
download source. Unlike `stripUrlCredentials()`, it scans the path of an
absolute URL too, so it also removes credentials that the library resolved into
a path, for example an `!#include` target or the `path` of a download error.

```ts
import { stripKnownUrlCredentials } from '@adguard/filters-downloader';

stripKnownUrlCredentials('https://origin.example/dir/user:pass@example.net/missing.txt');
// → 'https://origin.example/dir/example.net/missing.txt'

stripKnownUrlCredentials('sub/user:pass@example.org/missing.txt');
// → 'sub/example.org/missing.txt'
```

The last at sign of a path segment is the userinfo separator, so a Basic-auth
username can contain an at sign. The function removes the userinfo from every
path segment and from the authority. It accepts a scheme followed by one or
more slashes or backslashes, including `https:/` and `https:\`. Optional
leading whitespace stays as it is. The function removes the credentials after
it too. A `name:value@` segment in the query or the fragment stays unchanged. A
password whose space is not directly after the colon makes the segment
ambiguous with query data, so a scheme-less value can still be shortened there.

Use this function only for a value that is known to be a download source, for
example a resolved `!#include` target or a URL that the library requested.
Arbitrary rule text must stay unchanged, because a rule can contain a
`name:value@` segment that is not a credential. For arbitrary text, use
`stripUrlCredentials()`.

`redactErrorCredentials()` uses this function for its `knownUrl` argument, so a
consumer that sanitizes a resolved download source can use the exported
function instead of keeping a local copy.

The browser entry point exports the same function:

```ts
import { stripKnownUrlCredentials } from '@adguard/filters-downloader/browser';
```

---

### `redactErrorCredentials(error, knownUrl?)`

Removes the userinfo components from the message and the stack of an error,
from its own enumerable properties, and from the whole chain of its causes and
nested errors. Strings, plain objects, and arrays in the chain are redacted too.
The function changes the value in place, or returns a copy when the value cannot
be changed.

```ts
import { redactErrorCredentials } from '@adguard/filters-downloader';

const error = new Error('Failed: https://user:secret@example.org/filter.txt');
redactErrorCredentials(error);
error.message;
// → 'Failed: https://example.org/filter.txt'
```

`knownUrl` accepts a URL whose userinfo can contain any character, or a list of
`[value, sanitizedValue]` replacements for a local path that contains the URL.

```ts
const knownUrl = 'https://user:pa"ss@example.org/filter.txt';

const error = new Error(`Failed: ${knownUrl}`);
redactErrorCredentials(error, knownUrl);
error.message;
// → 'Failed: https://example.org/filter.txt'
```

Without `knownUrl`, the function redacts `http(s)` URLs, including `http:` and
`https:` without slashes, `ftp:`, `ws:`, and `wss:` URLs without slashes, and
URLs with a scheme followed by one or more slashes or a `//` prefix. It does
not redact a scheme-less value, for example
`new Error('Cannot open adg-user:pass@example.org/list.txt')`, so pass such a
value as `knownUrl`.

---

### `resolveIncludePath(includePath, filterOrigin)`

Resolves an `!#include` path against the directory of the file that contains
the directive. The result depends on the origin:

- a local path returns the relative path to download;
- a `file:` origin returns the relative URL path to download;
- a URL origin returns an absolute URL to download;
- `null` means the target leaves that directory.

For a URL origin the helper also accepts an absolute URL target and keeps it
only when it stays on the same origin inside the directory. For a `file:`
origin the helper accepts an absolute `file:` URL target and returns a relative
path. A Windows local path origin gets the same containment check and returns a
local relative path; a `file:` URL target on the server of a UNC origin
resolves inside the share of the origin, and a target on another server returns
`null`. A `file:` target with any other origin returns `null`. An
absolute `file:` target and a relative target under a `file:` origin are
returned as a relative URL path, so their segments are percent-encoded; a
relative target against a plain local origin is normalized but is not
percent-encoded.

```ts
import { resolveIncludePath } from '@adguard/filters-downloader';

resolveIncludePath('inclusion.txt', '/tmp/dir');
// → 'inclusion.txt'

resolveIncludePath('./sub//inclusion.txt', '/tmp/dir');
// → 'sub/inclusion.txt'

resolveIncludePath('sub/inclusion.txt', 'https://example.org/lists/main');
// → 'https://example.org/lists/main/sub/inclusion.txt'

resolveIncludePath('file:///lists/sub/inclusion.txt', 'file:///lists');
// → 'sub/inclusion.txt'

resolveIncludePath('file:///lists/a%20b.txt', 'file:///lists');
// → 'a%20b.txt'

resolveIncludePath('a#b.txt', 'file:///lists');
// → 'a%23b.txt'

resolveIncludePath('../secret.txt', '/tmp/dir');
// → null
```

The browser entry point exports both functions too.

## Documentation

- [Changelog](CHANGELOG.md)
- [Development](DEVELOPMENT.md)
- [LLM agent rules](AGENTS.md)

## Projects using FiltersDownloader

- [AdguardBrowserExtension] — AdGuard browser extension
- [FiltersCompiler] — compiles AdGuard filter lists from sources
- [HostlistCompiler] — compiles hosts blocklists from multiple sources
- [TSUrlFilter monorepo] — [adguard-api] package

[AdguardBrowserExtension]: https://github.com/AdguardTeam/AdguardBrowserExtension
[FiltersCompiler]: https://github.com/AdguardTeam/FiltersCompiler
[HostlistCompiler]: https://github.com/AdguardTeam/HostlistCompiler
[TSUrlFilter monorepo]: https://github.com/AdguardTeam/tsurlfilter
[adguard-api]: https://github.com/AdguardTeam/tsurlfilter/tree/master/packages/adguard-api
