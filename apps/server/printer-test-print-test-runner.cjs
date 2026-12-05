process.geteuid ??= () => 0;

import("tsx/esm").then(() => import("./printer-test-print-test.ts"));
