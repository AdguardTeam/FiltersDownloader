/* eslint-disable no-console */
// This file and `filters-downloader.test.ts` run under Node.js type stripping,
// which erases types only. Keep both files erasable: no `enum`, `namespace`
// with values, constructor parameter properties, or `<T>value` casts.
((): void => {
    // eslint-disable-next-line global-require
    const testRunner = require('node-qunit');

    testRunner.setup({
        log: {
            // log assertions overview
            assertions: false,
            // log expected and actual values for failed tests
            errors: true,
            // log tests overview
            tests: false,
            // log summary
            summary: true,
            // log global summary (all files)
            globalSummary: true,
            // log currently testing code file
            testing: false,
        },
        // max amount of ms child can be blocked, after that we assume running an infinite loop
        maxBlockDuration: 50 * 1000, // 50 seconds
    });

    const testCallback = (err: Error | null, report: { failed: number }): void => {
        if (err) {
            console.error(err);
            process.exit(1);
        }
        if (report.failed > 0) {
            process.exit(1);
        }
        console.log('\n✅  Tests completed successfully!\n');
    };

    testRunner.run({
        code: './dist/index.js',
        tests: './_qunit_tests_/filters-downloader.test.ts',
    }, testCallback);
})();
