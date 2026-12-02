import fs from 'fs/promises';
import os from 'os';
import path from 'path';

/**
 * Runs a test function with a temporary directory and removes the directory
 * afterwards, even when the test function fails.
 *
 * @param test Function that receives the path of the temporary directory.
 *
 * @returns The value returned by the test function.
 */
export const withTempDirectory = async <T>(
    test: (directory: string) => Promise<T>,
): Promise<T> => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'filters-downloader-'));

    try {
        return await test(directory);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
};
