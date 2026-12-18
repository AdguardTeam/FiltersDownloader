# Filters Downloader Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The `logger` option of `download()` and `downloadWithRaw()` accepts a
  consumer logger with optional `error`, `warn`, `info`, and `debug` methods.
  The library is silent when no logger is passed.
- The `FiltersDownloaderLogger` type is exported from the package root and the
  browser entry point.

### Changed

### Deprecated

- The `verbose` option of `downloadWithRaw()` is ignored. Use the `logger`
  option instead.

### Removed

### Fixed

### Security

## [4.1.0] - 2026-12-14

### Added

- `stripKnownUrlCredentials` is exported from the package root and the browser
  entry point. It redacts a download source URL or path, including credentials
  in the path and a username that contains `@`.

### Changed

- `stripUrlCredentials(value, true)` now removes userinfo from every path
  segment and accepts a username that contains `@`.

### Fixed

- `stripUrlCredentials()` and `stripKnownUrlCredentials()` no longer slow down
  quadratically on a value that repeats a scheme-less userinfo shape without
  separators, for example `user:pass@` repeated.
- A scheme-less `!#include` target whose first path segment has a userinfo
  component with `@` in the username, for example
  `!#include user@example.com:secret@example.org/filter.txt`, now fails, and
  the error hides the username and the password, including a password that
  contains a space or a `?` or `#` character.
- `redactErrorCredentials()` now removes path credentials from a known URL that
  starts with whitespace.

### Security

- `redactErrorCredentials()` and `redactUrlCredentials()` now remove the
  password from `ftp:`, `ws:`, and `wss:` URLs without slashes.

## [4.0.0] - 2026-12-08

## [4.0.0-beta.0] - 2026-12-07

### Added

- `redactErrorCredentials` and `resolveIncludePath` are exported from the
  package root and the browser entry point. The `KnownUrlReplacement` type is
  exported too. `redactErrorCredentials` accepts an optional `knownUrl`
  argument, a URL whose userinfo can contain any character or a list of
  `[value, sanitizedValue]` replacements.
- `stripUrlCredentials` accepts an optional `isSchemaless` argument. When it
  is `true`, the function also removes userinfo from a value without a scheme,
  for example `sub/user:pass@example.org/filter.txt`. The default is `false`,
  so existing calls keep the same behavior.

### Changed

- **Breaking:** The minimum supported Node.js version is now
  `^22.23.5 || ^24.22.3 || >=26.13.1`: 22.23.5 for 22.x, 24.22.3 for 24.x, and
  26.13.1 for 26.x and newer. Older releases on these lines are vulnerable to
  CVE-2026-111497, fixed in 22.23.4, 24.22.1 and 26.12.1, and to the
  vulnerabilities fixed in the November 2026 security releases. The 22.x floor
  is 22.23.5, the Node.js version the CI image runs.
- `!#include` directives are now fetched one at a time, so a filter with many
  includes resolves more slowly.
- **Breaking:** A filter with a scheme-less `!#include` target whose first path
  segment has the `userinfo@host` shape now fails instead of resolving, for
  example `!#include user:pass@example.org/filter.txt` or
  `!#include C:file@2x.txt`. A target that a URL origin used to drop now fails
  too. The error hides the credentials.

### Fixed

- A relative `!#include` in a filter under an absolute POSIX directory whose
  name contains a backslash now loads the included file.
- `getFilterUrlOrigin()` now returns the directory of a Windows path with
  backslash separators. A relative `!#include` in a filter loaded from such a
  path resolves inside the filter directory, including a filter in a drive
  root, for example `C:\rules.txt`. A nested include resolves from the
  directory of the included file too.
- `getFilterUrlOrigin()` returns a normalized directory URL for a URL source, so
  the result is always a valid URL without a query or fragment. For example,
  `https://example.org?list=a/b` gives `https://example.org`.
- An absolute `file:` include inside a Windows filter directory now resolves
  for a `file:` URL source and for a plain path source, including a UNC share.
- The Node.js build now loads a filter from a root `file:` URL, for example
  `download('file:///tmp/filters/main.txt')`. An absolute `file:` include inside
  the filter directory resolves in the Node.js build too when the filter is
  itself loaded from a `file:` URL.
- A relative include under a `file:` origin keeps `#`, `?`, and `%` in its
  file name.
- A source URL with a scheme that starts with `file` but is not `file:`, for
  example `files://example.org/filter.txt`, is now requested as an external URL
  instead of read as a local path.
- An absolute `file:` URL in an `!#include` directive no longer builds a
  doubled path. The library resolves the target inside the containing
  directory and requests the file once, for example
  `file:///filters/included.txt`. The library ignores a target outside the
  directory and does not request it.
- A `file:` `!#include` target in a filter that is not loaded from a `file:`
  URL is ignored.
- `downloadWithRaw()` now applies the `!#include` origin rule of `download()`
  to a local source: an absolute URL with a different origin rejects the
  update.
- An unspaced `!#if` operator no longer drops the last character of the left
  operand. For example, `!#if adguard&&adguard_ext_chromium` and
  `!#if adguard||unknown_platform` now resolve the condition correctly.
- `!#include` and local file error messages no longer show the userinfo
  component of a value without a scheme, for example
  `!#include user:pass@example.org/include.txt`, an `!#include` with no space
  before the target, or a local path that contains such a value. The redaction
  covers the directive line, the context lines, the filter URL, and the
  original error. A comment line is redacted too, because a comment is not a
  filtering rule. The browser build redacts a scheme-less url in the same way.
- An error message for an `!#include` that is resolved against a URL origin no
  longer shows the userinfo that the target put into the path of the resolved
  URL, for example
  `!#include sub/user:pass@example.org/missing.txt`. The message, the stack, and
  a nested error's `URL:` line contain the redacted resolved URL.
- A failing `!#include` no longer leaves unhandled promise rejections for the
  other includes in the same filter.
- An `!#include` that fails now stops the resolution: the includes after it are
  not fetched.
- An `!#if` condition with an empty operand, for example `!#if adguard||` or
  `!#if unknown_platform&&`, now throws `Invalid directives: Empty condition`.
- `compile()` returns a rejected promise for a directive error when the
  defined properties are passed. Both `await compile(...)` in `try/catch` and
  `compile(...).catch(...)` receive the error.
- The error for an empty `!#if` condition or an incorrect bracket now names
  the directive line and includes the context lines and, when known, the
  filter URL.
- A conditional block that contains a nested `!#if` now resolves the outer
  `!#else` to the correct branch, so the branch's rules are no longer dropped
  and the resolution no longer fails.
- A second `!#else` in the same conditional block, including a nested block,
  now throws `Found duplicate condition else branch:` with the directive line
  and the context lines.
- The `Found invalid directive !#else` error now names the `!#else` line and
  includes the context lines.
- An include no longer keeps `! Diff-Path:` lines from its leading header
  block, including consecutive lines and lines after a user-agent line such as
  `[Adblock Plus 2.0]`.
- A cyclic `!#include`, where a filter includes itself directly or through
  another file, now rejects with `Cyclic include detected`.
- `downloadWithRaw()` now resolves `!#if` conditions and `!#include` directives
  when a patch update fails or returns an unchanged filter, so the `filter`
  field contains the compiled rules on these paths.

## [3.1.1] - 2026-11-23

### Changed

- Updated [@adguard/diff-builder] to 1.1.9.

### Fixed

- `stripUrlCredentials` now removes a password that starts with digits and then
  contains `?` or `#`, for example `admin:2024#Secret1` or
  `admin:2024#Se/cret`, including a password without a username, for example
  `https://:2024#Se/cret@example.org`. Error messages and
  local-path errors no longer show such a password. The URL parser still leaves
  such a value unchanged, so the request target stays the same. The redaction
  keeps a path, query, or fragment that follows the host and otherwise ends at
  the last at sign in the URL token, so a password that itself contains an at
  sign is removed too. A token with a later at sign and no path, query, or
  fragment delimiter is removed up to the last at sign even when no host
  remains, for example `https://admin:2024#Se@cret@` now shows `https://`. Text
  after the URL stays unless an at sign follows it:
  the text between the URL and that at sign can belong to a password, so the
  redaction removes it together with the at sign. For example,
  `https://admin:2024#Secret1@example.org?a@b` now shows
  `https://example.org?a@b`, `https://fileserver:8080?x@example.org&y@z`
  shows `https://z`, and
  `Read https://admin:2024#Secret1@ and user@example.com now` shows
  `Read https://example.com now`. When a statement continues after a quoted
  URL, the removed text can include the closing quote:
  `Failed to request 'https://a:1#b' for admin@example.org` shows
  `Failed to request 'https://example.org`. A valid URL
  whose host is `localhost`, or whose single-label host has a numeric port and
  an at sign in the query or fragment with no path after the port, for example
  `https://localhost:8080#contact@example.org` and
  `https://fileserver:8080#x@example.org`, now shows `https://example.org`,
  because a leak is worse than a wrong host in display text. A path after the
  port keeps the value unchanged, for example
  `https://myhost:8080/path?email=user@example.com`. A password whose username
  contains a dot still cannot be told from a dotted host with a port, so such
  a value stays unchanged.

## [3.1.0] - 2026-11-16

### Added

- `stripUrlCredentials` is exported from the package root and the browser
  entry point. It removes the userinfo component from URLs in logs, error
  messages, and other display text without changing the URL used for a
  request.

### Fixed

- A relative `!#include` path that escapes the directory of the file containing
  the directive is now ignored instead of being downloaded or failing the
  filter update. The filter list still compiles, as in uBO
  [FiltersDownloader#27].
- Credentials from malformed source URLs no longer appear in error messages,
  stacks, causes, or other error properties. The URL parser recognizes
  `https:/`, `https:`, `https:\` and `https:///` forms, passwords with `?`,
  `#`, or spaces, and a username with a space. A password that starts with `?`
  or `#` is recognized too, including for a single-label host followed by a
  path, a query, a fragment, or the end of the value. An at sign in a query or
  fragment is no longer mistaken for credentials when the host has a dot. A
  valid URL whose single-label host has an empty port and an at sign in the
  query is read as credentials, because a leak is worse than a wrong host.
  Credentials inside a local path are removed from the
  error path as well as from the message. Nested plain objects and arrays in a
  cause chain are redacted too. Rule syntax after `//` in an error context is
  no longer shortened. A password that starts with digits and then contains
  `?` or `#` still cannot be told from a port and a fragment, so the parser
  leaves it as is.

## [3.0.1] - 2026-10-30

### Fixed

- The Node.js build no longer fails to download a source URL that contains
  credentials. The build now sends the credentials in an `Authorization: Basic`
  header, as versions before 3.0.0 did. Patch updates are skipped for such URLs,
  so the full filter is downloaded.
- The Node.js build now reports the source URL when reading a response body
  fails. The original error is kept as the error cause.

## [3.0.0] - 2026-10-26

## [3.0.0-beta.0] - 2026-10-23

### Changed

- **Breaking:** The Node.js build now requires Node.js 22.21+ (22.x) or 24+.
  Node.js 20 has no built-in proxy support for `fetch` [FiltersDownloader#35].
- **Breaking:** Stopped picking up a proxy from `HTTP_PROXY`, `HTTPS_PROXY` and
  `NO_PROXY` in the Node.js build on its own. To download through a proxy, set
  `NODE_USE_ENV_PROXY=1` [FiltersDownloader#35].
- **Breaking:** Removed the unused `allowEmptyResponse` argument from the
  `downloadWithRaw` method type. Use `options.allowEmptyResponse` instead.

### Removed

- Removed the `axios` dependency. The Node.js build downloads filters with the
  built-in `fetch`. This change also removes the vulnerable pinned `axios`
  version [FiltersDownloader#34] [FiltersDownloader#35].

### Fixed

- The browser build now retries an external filter download once after a
  transient network error.
- Fixed the Node.js build returning a filter whose content looks like JSON,
  such as `[]` or `123`, as a parsed value instead of a string
  [FiltersDownloader#35].
- A successful download no longer fails when the response URL is empty or
  cannot be parsed. The `Content-Type` and `Last-Modified` headers are still
  used when they are available.
- The browser build no longer reads response headers for local URLs whose
  response URL is reported, so an `XMLHttpRequest` implementation that throws
  from `getResponseHeader()` for such files no longer fails the download.
- Fixed the browser build failing with a `TypeError` on an empty local file.
  It now throws `Response is empty`, or returns an empty filter with
  `allowEmptyResponse`.
- Removed the redundant `Pragma: no-cache` and `Content-Type` request headers
  from browser downloads. The `Pragma` header caused CORS preflight requests
  that some filter hosts reject.

## [2.4.5] - 2026-07-14

## [2.4.3] - 2026-04-03

### Added

- `headers` property to `DownloadResult` with the `Last-Modified` HTTP response
  header from filter downloads [AdguardBrowserExtension#3407].

### Changed

- Updated [@adguard/diff-builder] to 1.1.4.

[2.4.3]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.4.2...v2.4.3
[AdguardBrowserExtension#3407]: https://github.com/AdguardTeam/AdguardBrowserExtension/issues/3407

## [2.4.2] - 2025-06-30

### Changed

- Updated [@adguard/diff-builder] to 1.1.2.

[2.4.2]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.4.1...v2.4.2

## [2.4.1] - 2025-06-09

### Changed

- Updated [@adguard/diff-builder] to 1.1.1.

[2.4.1]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.4.0...v2.4.1

## [2.4.0] - 2025-03-27

### Changed

- Updated [@adguard/diff-builder] to 1.1.0.

[2.4.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.3.1...v2.4.0

## [2.3.1] - 2025-03-11

### Added

- `allowEmptyResponse` option for download empty files. [HostlistCompiler#85]

[2.3.1]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.3.0...v2.3.1
[HostlistCompiler#85]: https://github.com/AdguardTeam/HostlistCompiler/issues/85

## [2.3.0] - 2025-03-06

### Fixed

- `filterOrigin` path duplication while download local file. [HostlistCompiler#82]

[2.3.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.2.6...v2.3.0
[HostlistCompiler#82]: https://github.com/AdguardTeam/HostlistCompiler/issues/82

## [2.2.6] - 2024-12-13

### Changed

- Better description of exported types in package.json.

[2.2.6]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.2.4...v2.2.6

## [2.2.4] - 2024-12-06

### Changed

- Improved error message during `!#include` and condition directives resolving [FiltersCompiler#213].

[2.2.4]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.2.3...v2.2.4
[FiltersCompiler#213]: https://github.com/AdguardTeam/FiltersCompiler/issues/213

## [2.2.3] - 2024-11-25

### Added

- Ability to add filters from Google Drive [AdguardBrowserExtension#2908].

[2.2.3]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.2.2...v2.2.3
[AdguardBrowserExtension#2908]: https://github.com/AdguardTeam/AdguardBrowserExtension/issues/2908

## [2.2.2] - 2024-07-11

### Added

- `adguard_ext_chromium_mv3` optional property to the `DefinedExpressions` type.

[2.2.2]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.2.1...v2.2.2

## [2.2.1] - 2024-05-22

### Changed

- Improved error handling during include directives resolving.

[2.2.1]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.2.0...v2.2.1

## [2.2.0] - 2024-03-26

### Changed

- rawFilter is returned as a string, so that new lines can be preserved.

[2.2.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.1.2...v2.2.0

## [2.1.2] - 2024-03-25

### Added

- `isPatchUpdateFailed` flag in the result of `downloadWithRaw()` method to indicate
  that patch application failed [AdguardBrowserExtension#2717].

### Changed

- Updated [@adguard/diff-builder] to 1.0.17.

[2.1.2]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.1.1...v2.1.2
[AdguardBrowserExtension#2717]: https://github.com/AdguardTeam/AdguardBrowserExtension/issues/2717

## [2.1.1] - 2024-03-13

### Changed

- Added validation of checksums for filters updates.

[2.1.1]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.0.7...v2.1.1

## [2.0.7] - 2024-01-17

### Changed

- Updated [@adguard/diff-builder] to 1.0.13.

[2.0.7]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.0.6...v2.0.7

## [2.0.6] - 2024-01-17

### Changed

- Updated [@adguard/diff-builder] to 1.0.12.

[2.0.6]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.0.5...v2.0.6

## [2.0.5] - 2024-01-11

### Changed

- Updated [@adguard/diff-builder] to 1.0.10.

[2.0.5]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.0.4...v2.0.5

## [2.0.4] - 2024-01-11

### Fixed

- Split lines considering all possible line endings.

[2.0.4]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.0.3...v2.0.4

## [2.0.3] - 2023-12-29

### Fixed

- Performance regression in resolveInclude

[2.0.3]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.0.2...v2.0.3

## [2.0.2] - 2023-12-29

### Changed

- Updated [@adguard/diff-builder] to 1.0.8.

[2.0.2]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.0.1...v2.0.2

## [2.0.1] - 2023-12-29

### Changed

- Updated [@adguard/diff-builder] to 1.0.7.

[2.0.1]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.0.0...v2.0.1

## [2.0.0] - 2023-12-27

### Added

- TypeScript support.
- Using [@adguard/diff-builder] library to load filters updates by patches.

[2.0.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v1.1.23...v2.0.0

## [1.1.23] - 2023-11-09

### Fixed

- Cannot add a custom filter list with a .php URL [AdguardBrowserExtension#1723].

[1.1.23]: https://github.com/AdguardTeam/FiltersDownloader/compare/v1.1.21...v1.1.23
[AdguardBrowserExtension#1723]: https://github.com/AdguardTeam/AdguardBrowserExtension/issues/1723

## [1.1.21] - 2023-10-20

### Fixed

- Validation of included urls.

[1.1.21]: https://github.com/AdguardTeam/FiltersDownloader/compare/v1.1.20...v1.1.21

## [1.1.20] - 2023-10-10

### Added

- `!#else` pre-processor directive support [#20].

[#20]: https://github.com/AdguardTeam/FiltersDownloader/issues/20
[1.1.20]: https://github.com/AdguardTeam/FiltersDownloader/compare/v1.1.15...v1.1.20

## [1.1.15] - 2022-11-25

### Fixed

- Too large filter list including [AdGuardForSafari#720](https://github.com/AdguardTeam/AdGuardForSafari/issues/720).

[1.1.15]: https://github.com/AdguardTeam/FiltersDownloader/compare/v1.1.14...v1.1.15

[@adguard/diff-builder]: https://github.com/AdguardTeam/DiffBuilder/blob/master/CHANGELOG.md

[Unreleased]: https://github.com/AdguardTeam/FiltersDownloader/compare/v4.1.0...HEAD
[4.1.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v4.0.0-beta.0...v4.0.0
[4.0.0-beta.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v3.1.1...v4.0.0-beta.0
[3.1.1]: https://github.com/AdguardTeam/FiltersDownloader/compare/v3.1.0...v3.1.1
[3.1.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v3.0.1...v3.1.0
[3.0.1]: https://github.com/AdguardTeam/FiltersDownloader/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v3.0.0-beta.0...v3.0.0
[3.0.0-beta.0]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.4.5...v3.0.0-beta.0

[2.4.5]: https://github.com/AdguardTeam/FiltersDownloader/compare/v2.4.4...v2.4.5

[FiltersDownloader#34]: https://github.com/AdguardTeam/FiltersDownloader/issues/34
[FiltersDownloader#35]: https://github.com/AdguardTeam/FiltersDownloader/issues/35
[FiltersDownloader#27]: https://github.com/AdguardTeam/FiltersDownloader/issues/27
