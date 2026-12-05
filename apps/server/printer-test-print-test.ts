import assert from "node:assert/strict";
import {
  HardwareError,
  type PrintJobResult,
  type TestPrintInput,
} from "../../packages/hardware-core/src/index.ts";
import {
  mapPrinterDiscovery,
  type PrinterDiscoveryResponse,
} from "../desktop/src/main/hardware/printer-discovery.ts";
import {
  createElectronPrinterSubmissionPort,
  createWindowsPrinterTestAdapter,
  validateTestPrintInput,
  validateWindowsTestPrintResult,
  type ElectronPrintWindow,
  type WindowsPrintSubmission,
} from "../desktop/src/main/hardware/windows-printer-test-adapter.ts";
import { createDiagnosticTestPrintDocument } from "../desktop/src/main/hardware/test-print-document.ts";
import {
  PRINTER_IPC_CHANNELS,
  registerPrinterTestPrintIpcHandler,
  type PrinterConfigurationIpcService,
} from "../desktop/src/main/hardware/printer-ipc.ts";
import {
  createPrinterConfigurationStore,
  createPrinterConfigurationService,
} from "../desktop/src/main/hardware/printer-configuration.ts";
import { createMainSessionLifecycle } from "../desktop/src/main/session-lifecycle.ts";

const timestamp = "2026-11-24T10:20:30.000Z";
const printers = [
  {
    name: "Receipt_Queue_A",
    displayName: "Front counter <printer & till>",
    options: { "printer-is-accepting-jobs": true },
  },
];
const discovered = mapPrinterDiscovery(printers, timestamp);
if (discovered.status === "unavailable")
  throw new Error("Invalid printer fixture.");
const printer = discovered.devices[0];
const input: TestPrintInput = {
  requestId: "123e4567-e89b-42d3-a456-426614174000",
  attemptId: "123e4567-e89b-42d3-a456-426614174001",
  printerId: printer.identity.id,
  paperWidth: "58mm",
};

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

async function documentTests() {
  const narrow = createDiagnosticTestPrintDocument(
    "Front <counter> & till",
    "58mm",
    timestamp,
  );
  const wide = createDiagnosticTestPrintDocument(
    "Back counter",
    "80mm",
    timestamp,
  );
  assert.match(narrow, /@page \{ size: 58mm 80mm;/);
  assert.match(wide, /@page \{ size: 80mm 80mm;/);
  assert.match(narrow, /Retaily/);
  assert.match(narrow, /TEST PRINT/);
  assert.match(narrow, /Front &lt;counter&gt; &amp; till/);
  assert.match(narrow, /58mm/);
  assert.match(narrow, /2026-11-24 10:20:30 UTC/);
  assert.match(narrow, /Diagnostic page for the configured printer queue/);
  assert.match(narrow, /END OF TEST PRINT/);
  assert.doesNotMatch(narrow, /<script|<img|sale|customer|payment/i);
  assert.throws(() =>
    createDiagnosticTestPrintDocument("Printer", "58mm", "invalid"),
  );
}

async function adapterTests() {
  let submissionCount = 0;
  const submissionState: {
    submitted: { systemName: string; paperWidth: string; html: string } | null;
  } = { submitted: null };
  let submission: WindowsPrintSubmission = {
    status: "accepted",
    acceptedAt: timestamp,
  };
  const adapter = createWindowsPrinterTestAdapter(
    {
      async getPrinters() {
        return printers;
      },
    },
    {
      async submit(value) {
        submissionCount += 1;
        submissionState.submitted = value;
        return submission;
      },
    },
    () => timestamp,
  );

  const accepted = await adapter.testPrint(input);
  assert.equal(accepted.status, "accepted");
  if (accepted.status === "accepted") {
    assert.equal(accepted.acceptedBy, "adapter");
    assert.equal(accepted.requestId, input.requestId);
    assert.equal(accepted.attemptId, input.attemptId);
  }
  assert.equal(submissionCount, 1);
  assert.equal(
    submissionState.submitted?.systemName,
    "Receipt_Queue_A",
    "only the fresh OS queue name reaches Electron in main",
  );
  assert.equal(submissionState.submitted?.paperWidth, "58mm");
  assert.match(submissionState.submitted?.html ?? "", /TEST PRINT/);

  const staleInput = {
    ...input,
    printerId: `windows-printer-queue:${"0".repeat(64)}`,
  };
  const stale = await adapter.testPrint(staleInput);
  assert.equal(stale.status, "failed");
  if (stale.status === "failed")
    assert.equal(stale.error.code, "DEVICE_UNAVAILABLE");
  assert.equal(
    submissionCount,
    1,
    "stale IDs are rejected before queue submission",
  );

  const removedAdapter = createWindowsPrinterTestAdapter(
    {
      async getPrinters() {
        return [];
      },
    },
    {
      async submit() {
        throw new Error("must not submit");
      },
    },
    () => timestamp,
  );
  const removed = await removedAdapter.testPrint(input);
  assert.equal(
    removed.status,
    "failed",
    "a queue removed since settings discovery is rejected",
  );
  if (removed.status === "failed")
    assert.equal(removed.error.code, "DEVICE_UNAVAILABLE");

  submission = { status: "failed", failedAt: timestamp };
  const rejected = await adapter.testPrint({
    ...input,
    attemptId: "123e4567-e89b-42d3-a456-426614174002",
  });
  assert.equal(rejected.status, "failed");
  if (rejected.status === "failed") {
    assert.equal(rejected.error.code, "PRINT_REJECTED");
    assert.equal(rejected.error.message, "The printer rejected the print job.");
  }

  submission = { status: "outcome-unknown", observedAt: timestamp };
  const beforeUnknown = submissionCount;
  const ambiguous = await adapter.testPrint({
    ...input,
    attemptId: "123e4567-e89b-42d3-a456-426614174003",
  });
  assert.equal(ambiguous.status, "outcome-unknown");
  if (ambiguous.status === "outcome-unknown") {
    assert.equal(ambiguous.error.code, "OUTCOME_UNKNOWN");
    assert.equal(ambiguous.error.outcome, "unknown");
  }
  assert.equal(
    submissionCount,
    beforeUnknown + 1,
    "an ambiguous result is not automatically resubmitted",
  );

  const errorAdapter = createWindowsPrinterTestAdapter(
    {
      async getPrinters() {
        return printers;
      },
    },
    {
      async submit() {
        throw new Error("C:\\private\\driver path and stack");
      },
    },
    () => timestamp,
  );
  const normalized = await errorAdapter.testPrint({
    ...input,
    attemptId: "123e4567-e89b-42d3-a456-426614174004",
  });
  assert.equal(normalized.status, "outcome-unknown");
  assert.doesNotMatch(JSON.stringify(normalized), /private|driver path|stack/);

  assert.equal(validateTestPrintInput({ ...input, extra: "bad" }), null);
  assert.equal(validateTestPrintInput({ ...input, paperWidth: "100mm" }), null);
  assert.equal(
    validateWindowsTestPrintResult(
      {
        ...accepted,
        adapterJobId: "native-path:C:\\private",
      },
      input,
    )?.status,
    "accepted",
    "reconstruction drops untrusted extra fields",
  );
  assert.equal(
    validateWindowsTestPrintResult(
      {
        ...accepted,
        status: "completed",
        completion: { reportedBy: "device", physicalDeviceConfirmed: true },
      },
      input,
    ),
    null,
    "the Windows API cannot claim completion",
  );
  assert.equal(printer.availability, "unknown");
  assert.equal(printer.defaultStatus, "unknown");
  assert.equal(printer.queueAcceptance, "accepting");
}

class FakePrintWindow {
  webContents: ElectronPrintWindow["webContents"];
  loadedUrl = "";
  destroyed = false;
  destroyCalls = 0;
  printCalls = 0;
  options: unknown = null;

  private closedListener: (() => void) | null = null;
  private onPrint: (
    callback: (success: boolean, failureReason: string) => void,
  ) => void;
  private onLoad: (url: string) => Promise<void>;

  constructor(
    print: (
      callback: (success: boolean, failureReason: string) => void,
    ) => void,
    load: (url: string) => Promise<void> = async () => {},
  ) {
    this.onPrint = print;
    this.onLoad = load;

    this.webContents = {
      print: (options, callback) => {
        this.printCalls += 1;
        this.options = options;
        this.onPrint(callback);
      },
    };
  }

  async loadURL(url: string) {
    this.loadedUrl = url;
    await this.onLoad(url);
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    this.destroyCalls += 1;

    if (this.destroyed) return;

    this.destroyed = true;
    this.closedListener?.();
  }

  close() {
    if (this.destroyed) return;

    this.destroyed = true;
    this.closedListener?.();
  }

  once(_event: "closed", listener: () => void) {
    this.closedListener = listener;
    return this;
  }
}

async function electronSubmissionPortTests() {
  const windowState: { latest: FakePrintWindow | null } = {
    latest: null,
  };

  // 1. Successful loading and printing.
  const port = createElectronPrinterSubmissionPort(
    () => {
      windowState.latest = new FakePrintWindow((callback) =>
        callback(true, ""),
      );
      return windowState.latest as unknown as ElectronPrintWindow;
    },
    () => timestamp,
    20,
    20,
  );

  const accepted = await port.submit({
    systemName: "Receipt_Queue_A",
    paperWidth: "58mm",
    html: "<main>test</main>",
  });

  assert.equal(accepted.status, "accepted");
  assert.equal(windowState.latest?.destroyed, true);
  assert.equal(windowState.latest?.destroyCalls, 1);
  assert.equal(windowState.latest?.printCalls, 1);
  assert.match(
    decodeURIComponent(windowState.latest?.loadedUrl.split(",")[1] ?? ""),
    /<main>test<\/main>/,
  );

  const options = windowState.latest?.options as {
    silent: boolean;
    deviceName: string;
    pageSize: { width: number; height: number };
  };

  assert.equal(options.silent, true);
  assert.equal(options.deviceName, "Receipt_Queue_A");
  assert.deepEqual(options.pageSize, {
    width: 58_000,
    height: 80_000,
  });

  // 2. Loading never completes. It must time out and destroy the window.
  let loadingWindow: FakePrintWindow | null = null;

  const loadingTimeoutPort = createElectronPrinterSubmissionPort(
    () => {
      loadingWindow = new FakePrintWindow(
        () => {
          throw new Error("Printing must not start.");
        },
        () => new Promise<void>(() => {}),
      );

      return loadingWindow as unknown as ElectronPrintWindow;
    },
    () => timestamp,
    100,
    10,
  );

  const loadingTimeout = await loadingTimeoutPort.submit({
    systemName: "Queue",
    paperWidth: "80mm",
    html: "",
  });

  assert.equal(loadingTimeout.status, "failed");
  assert.equal(loadingWindow?.destroyed, true);
  assert.equal(loadingWindow?.destroyCalls, 1);
  assert.equal(
    loadingWindow?.printCalls,
    0,
    "printing must not start after a loading timeout",
  );

  // 3. Window closes during loading.
  let closingWindow: FakePrintWindow | null = null;
  const loadStarted = deferred<void>();
  const neverLoad = deferred<void>();

  const closingPort = createElectronPrinterSubmissionPort(
    () => {
      closingWindow = new FakePrintWindow(
        () => {
          throw new Error("Printing must not start after window closure.");
        },
        async () => {
          loadStarted.resolve();
          await neverLoad.promise;
        },
      );

      return closingWindow as unknown as ElectronPrintWindow;
    },
    () => timestamp,
    100,
    100,
  );

  const closingPending = closingPort.submit({
    systemName: "Queue",
    paperWidth: "58mm",
    html: "",
  });

  await loadStarted.promise;
  closingWindow?.close();

  const closedDuringLoad = await closingPending;

  assert.equal(closedDuringLoad.status, "failed");
  assert.equal(closingWindow?.destroyed, true);
  assert.equal(
    closingWindow?.printCalls,
    0,
    "printing must not start after the window closes during loading",
  );

  // 4. Loading completes after its timeout.
  const lateLoad = deferred<void>();
  let lateLoadWindow: FakePrintWindow | null = null;

  const lateLoadPort = createElectronPrinterSubmissionPort(
    () => {
      lateLoadWindow = new FakePrintWindow(
        () => {
          throw new Error("Late loading must not trigger printing.");
        },
        () => lateLoad.promise,
      );

      return lateLoadWindow as unknown as ElectronPrintWindow;
    },
    () => timestamp,
    100,
    10,
  );

  const lateLoadPending = lateLoadPort.submit({
    systemName: "Queue",
    paperWidth: "58mm",
    html: "",
  });

  const lateLoadResult = await lateLoadPending;

  assert.equal(lateLoadResult.status, "failed");
  assert.equal(lateLoadWindow?.destroyed, true);
  assert.equal(lateLoadWindow?.printCalls, 0);

  lateLoad.resolve();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(
    lateLoadWindow?.printCalls,
    0,
    "a late load completion must never start printing",
  );
  assert.equal(lateLoadWindow?.destroyCalls, 1);

  // 5. Print callback never arrives. The result must be ambiguous.
  let noCallbackWindow: FakePrintWindow | null = null;

  const noCallbackPort = createElectronPrinterSubmissionPort(
    () => {
      noCallbackWindow = new FakePrintWindow(() => {});
      return noCallbackWindow as unknown as ElectronPrintWindow;
    },
    () => timestamp,
    10,
    100,
  );

  const noCallbackResult = await noCallbackPort.submit({
    systemName: "Queue",
    paperWidth: "80mm",
    html: "",
  });

  assert.equal(noCallbackResult.status, "outcome-unknown");
  assert.equal(noCallbackWindow?.destroyed, true);
  assert.equal(noCallbackWindow?.destroyCalls, 1);
  assert.equal(noCallbackWindow?.printCalls, 1);

  // 6. A callback arriving after timeout cannot change the result.
  let delayedCallback:
    | ((success: boolean, failureReason: string) => void)
    | null = null;

  let delayedWindow: FakePrintWindow | null = null;

  const delayedCallbackPort = createElectronPrinterSubmissionPort(
    () => {
      delayedWindow = new FakePrintWindow((callback) => {
        delayedCallback = callback;
      });

      return delayedWindow as unknown as ElectronPrintWindow;
    },
    () => timestamp,
    10,
    100,
  );

  const delayedPending = delayedCallbackPort.submit({
    systemName: "Queue",
    paperWidth: "58mm",
    html: "",
  });

  const timedOutResult = await delayedPending;

  assert.equal(timedOutResult.status, "outcome-unknown");
  assert.equal(delayedWindow?.destroyed, true);
  assert.equal(delayedWindow?.destroyCalls, 1);

  delayedCallback?.(true, "");
  await Promise.resolve();

  assert.equal(
    timedOutResult.status,
    "outcome-unknown",
    "a late success callback must not overwrite the timeout result",
  );
  assert.equal(
    delayedWindow?.destroyCalls,
    1,
    "late callbacks must not trigger repeated cleanup",
  );

  // 7. A window closing during printing is an ambiguous outcome.
  let shutdownWindow: FakePrintWindow | null = null;
  const printStarted = deferred<void>();

  const shutdownPort = createElectronPrinterSubmissionPort(
    () => {
      shutdownWindow = new FakePrintWindow(() => {
        printStarted.resolve();
      });

      return shutdownWindow as unknown as ElectronPrintWindow;
    },
    () => timestamp,
    100,
    100,
  );

  const shutdownPending = shutdownPort.submit({
    systemName: "Queue",
    paperWidth: "58mm",
    html: "",
  });

  await printStarted.promise;
  shutdownWindow?.close();

  const shutdownResult = await shutdownPending;

  assert.equal(shutdownResult.status, "outcome-unknown");
  assert.equal(shutdownWindow?.destroyed, true);
  assert.equal(
    shutdownWindow?.destroyCalls,
    0,
    "an already-closed window should not be destroyed again",
  );
}

async function ipcAndSessionTests() {
  let serialized: string | null = null;
  let configReads = 0;
  const store = createPrinterConfigurationStore(
    {
      async read() {
        return serialized;
      },
      async write(value) {
        serialized = value;
      },
    },
    () => timestamp,
  );
  const config = createPrinterConfigurationService(store, {
    async discover() {
      return discovered;
    },
  });
  await config.save({ printerId: printer.identity.id, paperWidth: "58mm" });
  const configurationService: PrinterConfigurationIpcService = {
    async read() {
      configReads += 1;
      return config.read();
    },
    save: config.save,
  };

  const lifecycle = createMainSessionLifecycle("session-a");
  const lookupStarted = deferred<void>();
  const permissions = deferred<readonly string[] | null>();
  let submits = 0;
  const adapter = createWindowsPrinterTestAdapter(
    {
      async getPrinters() {
        return printers;
      },
    },
    {
      async submit() {
        submits += 1;
        return { status: "accepted", acceptedAt: timestamp };
      },
    },
    () => timestamp,
  );
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const registrar = {
    handle(channel: string, handler: (...args: unknown[]) => unknown) {
      handlers.set(channel, handler);
    },
  };
  const authorization = {
    async authorizeTestPrint() {
      const session = await lifecycle.authorize(
        "settings.manage",
        async (token) => {
          assert.equal(token, "session-a");
          lookupStarted.resolve();
          return permissions.promise;
        },
      );
      return session
        ? <T>(operation: () => Promise<T>) =>
            lifecycle.commitIfCurrent(session, operation)
        : null;
    },
  };
  const sender = {};
  registerPrinterTestPrintIpcHandler(
    registrar as never,
    configurationService,
    adapter,
    authorization,
    (event) => event.sender === sender,
  );
  const handler = handlers.get(PRINTER_IPC_CHANNELS.testPrint)!;
  const event = { sender };
  const pending = Promise.resolve(handler(event));
  await lookupStarted.promise;
  await lifecycle.invalidate();
  permissions.resolve(["settings.manage"]);
  const denied = (await pending) as { ok: boolean; error?: { code: string } };
  assert.equal(denied.ok, false);
  assert.equal(denied.error?.code, "PERMISSION_DENIED");
  assert.equal(configReads, 0);
  assert.equal(
    submits,
    0,
    "old authorization cannot initiate a test print after logout",
  );

  // Fresh authenticated permission reaches submission; logout waits at the submission boundary.
  await lifecycle.replaceToken("session-b");
  const submitStarted = deferred<void>();
  const releaseSubmit = deferred<void>();
  const pendingPort = createWindowsPrinterTestAdapter(
    {
      async getPrinters() {
        return printers;
      },
    },
    {
      async submit() {
        submitStarted.resolve();
        await releaseSubmit.promise;
        return { status: "accepted", acceptedAt: timestamp };
      },
    },
    () => timestamp,
  );
  const validAuthorization = {
    async authorizeTestPrint() {
      const session = await lifecycle.authorize("settings.manage", async () => [
        "settings.manage",
      ]);
      return session
        ? <T>(operation: () => Promise<T>) =>
            lifecycle.commitIfCurrent(session, operation)
        : null;
    },
  };
  const secondHandlers = new Map<string, (...args: unknown[]) => unknown>();
  const secondRegistrar = {
    handle(channel: string, callback: (...args: unknown[]) => unknown) {
      secondHandlers.set(channel, callback);
    },
  };
  registerPrinterTestPrintIpcHandler(
    secondRegistrar as never,
    configurationService,
    pendingPort,
    validAuthorization,
    (received) => received.sender === sender,
  );
  const secondHandler = secondHandlers.get(PRINTER_IPC_CHANNELS.testPrint)!;
  const acceptedPending = Promise.resolve(secondHandler(event));
  await submitStarted.promise;
  let logoutFinished = false;
  const logout = lifecycle.invalidate().then(() => {
    logoutFinished = true;
  });
  assert.equal(
    logoutFinished,
    false,
    "logout waits while submission owns the lifecycle guard",
  );
  releaseSubmit.resolve();
  const accepted = (await acceptedPending) as {
    ok: boolean;
    data?: PrintJobResult;
  };
  await logout;
  assert.equal(accepted.ok, true);
  assert.equal(accepted.data?.status, "accepted");
  assert.equal(accepted.data?.attemptId !== undefined, true);
  assert.equal(lifecycle.currentToken(), null);

  const unauthorizedHandlers = new Map<
    string,
    (...args: unknown[]) => unknown
  >();
  const unauthorizedRegistrar = {
    handle(channel: string, callback: (...args: unknown[]) => unknown) {
      unauthorizedHandlers.set(channel, callback);
    },
  };
  registerPrinterTestPrintIpcHandler(
    unauthorizedRegistrar as never,
    configurationService,
    adapter,
    { authorizeTestPrint: async () => null },
    (received) => received.sender === sender,
  );
  const unauthorized = (await Promise.resolve(
    unauthorizedHandlers.get(PRINTER_IPC_CHANNELS.testPrint)!(event),
  )) as {
    ok: boolean;
    error?: { code: string; message: string };
  };
  assert.deepEqual(unauthorized, {
    ok: false,
    error: {
      code: "PERMISSION_DENIED",
      message: "You do not have permission to change printer settings.",
      outcome: "rejected",
    },
  });
  assert.equal(
    configReads,
    1,
    "unauthorized requests cannot read config or submit",
  );
  assert.equal(submits, 0);
}

async function main() {
  await documentTests();
  await adapterTests();
  await electronSubmissionPortTests();
  await ipcAndSessionTests();
  assert.deepEqual(
    new HardwareError("OUTCOME_UNKNOWN", "unknown").toInfo().outcome,
    "unknown",
  );
  console.log("PASS: Windows printer test-print adapter tests");
}

void main();
