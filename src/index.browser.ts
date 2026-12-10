import {
    redactErrorCredentials,
    stripKnownUrlCredentials,
    stripUrlCredentials,
    type KnownUrlReplacement,
} from './common/url';
import { resolveIncludePath } from './common/include-path';
import {
    type IFiltersDownloader,
    DefinedExpressions,
    FiltersDownloaderCreator,
    type DownloadResult,
    type FiltersDownloaderLogger,
} from './filters-downloader-creator';
import {
    getLocalFile,
    getExternalFile,
    getExternalFileHeaders,
} from './browser/file-download-wrapper';

const FiltersDownloader = FiltersDownloaderCreator({
    getLocalFile,
    getExternalFile,
    getExternalFileHeaders,
});

export {
    FiltersDownloader,
    redactErrorCredentials,
    resolveIncludePath,
    stripKnownUrlCredentials,
    stripUrlCredentials,
    type DownloadResult,
    type IFiltersDownloader,
    type FiltersDownloaderLogger,
    DefinedExpressions,
    type KnownUrlReplacement,
};
