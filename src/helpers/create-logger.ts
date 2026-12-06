import { type FiltersDownloaderLogger } from '../filters-downloader-creator';

/**
 * Logger with every method defined, so a caller does not check a level for
 * `undefined`.
 */
export interface NormalizedFiltersDownloaderLogger {
    /**
     * Logs an error message.
     */
    error: (message: string) => void;

    /**
     * Logs a warning message.
     */
    warn: (message: string) => void;

    /**
     * Logs an informational message.
     */
    info: (message: string) => void;

    /**
     * Logs a debug message.
     */
    debug: (message: string) => void;
}

/**
 * Creates a logger that calls the methods of a consumer logger.
 *
 * A missing method drops the message, so a consumer can pass a partial logger.
 * An exception from a consumer method is ignored, because logging must not
 * break a download.
 *
 * @param logger Consumer logger, or `undefined` to write nothing.
 *
 * @returns Logger with every method defined.
 */
const createLogger = (logger?: FiltersDownloaderLogger): NormalizedFiltersDownloaderLogger => {
    const createMethod = (
        method?: (message: string) => void,
    ): (message: string) => void => (message: string): void => {
        if (method === undefined) {
            return;
        }

        try {
            method(message);
        } catch {
            // A consumer logger must not break a download.
        }
    };

    return {
        error: createMethod(logger?.error),
        warn: createMethod(logger?.warn),
        info: createMethod(logger?.info),
        debug: createMethod(logger?.debug),
    };
};

export { createLogger };
