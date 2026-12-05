import assert from "node:assert/strict";
import * as fileSystem from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createFilePrinterConfigurationStorage,
  createPrinterConfigurationService,
  createPrinterConfigurationStore,
  findConfiguredPrinter,
  validatePrinterConfiguration,
  validatePrinterConfigurationInput,
  type PrinterConfiguration,
  type PrinterConfigurationFileOperations,
} from "../desktop/src/main/hardware/printer-configuration.ts";
import {
  mapPrinterDiscovery,
  type PrinterDiscoveryResponse,
} from "../desktop/src/main/hardware/printer-discovery.ts";
import {
  PRINTER_IPC_CHANNELS,
  registerPrinterIpcHandlers,
  type PrinterDiscoveryService,
} from "../desktop/src/main/hardware/printer-ipc.ts";
import { requestPrinterPermissions } from "../desktop/src/main/hardware/printer-authorization.ts";
import { createMainSessionLifecycle } from "../desktop/src/main/session-lifecycle.ts";

const timestamp = "2026-11-24T11:00:00.000Z";

const printerAResult = mapPrinterDiscovery([
  { name: "Receipt_Queue_A", displayName: "Front counter printer", options: {} },
], timestamp);
if (printerAResult.status === "unavailable") throw new Error("Invalid printer A fixture.");
const printerBResult = mapPrinterDiscovery([
  { name: "Receipt_Queue_B", displayName: "Back counter printer", options: {} },
], timestamp);
if (printerBResult.status === "unavailable") throw new Error("Invalid printer B fixture.");
const printerA = printerAResult.devices[0];
const printerB = printerBResult.devices[0];

async function filesystemPersistenceTests() {
  const directory = await fileSystem.mkdtemp(path.join(tmpdir(), "retaily-printer-config-"));
  try {
    const storage = createFilePrinterConfigurationStorage(directory);
    const store = createPrinterConfigurationStore(storage, () => timestamp);
    const first = await store.save({ printerId: printerA.identity.id, paperWidth: "58mm" });
    assert.equal(first.paperWidth, "58mm", "the initial configuration should be created");

    const replacement = await store.save({ printerId: printerB.identity.id, paperWidth: "80mm" });
    assert.equal(replacement.printerId, printerB.identity.id, "an explicit save should replace the previous configuration");
    assert.equal(replacement.paperWidth, "80mm");

    // A new store instance simulates a process restart and must reload the same file.
    const restartedStore = createPrinterConfigurationStore(
      createFilePrinterConfigurationStorage(directory),
      () => timestamp,
    );
    assert.deepEqual(await restartedStore.read(), { state: "configured", configuration: replacement });

    await storage.write("{malformed JSON");
    assert.deepEqual(await restartedStore.read(), { state: "invalid", configuration: null });
    await store.save({ printerId: printerB.identity.id, paperWidth: "80mm" });

    const failingOperations: PrinterConfigurationFileOperations = {
      mkdir: fileSystem.mkdir,
      readFile: fileSystem.readFile,
      rename: fileSystem.rename,
      rm: fileSystem.rm,
      stat: fileSystem.stat,
      async writeFile(filePath, _data, options) {
        // Simulate a process/write failure after a partial temp file has appeared.
        await fileSystem.writeFile(filePath, "partial write", options);
        throw new Error("simulated interrupted write");
      },
    };
    const failingStore = createPrinterConfigurationStore(
      createFilePrinterConfigurationStorage(directory, failingOperations),
      () => timestamp,
    );
    await assert.rejects(
      failingStore.save({ printerId: printerA.identity.id, paperWidth: "58mm" }),
      /simulated interrupted write/,
    );
    assert.deepEqual(await restartedStore.read(), { state: "configured", configuration: replacement });
    assert.deepEqual(
      (await fileSystem.readdir(directory)).filter((file) => file.endsWith(".tmp")),
      [],
      "failed writes should remove their temporary file",
    );

    // Force the atomic rename to fail after a complete temp file was written.
    const failingRenameOperations: PrinterConfigurationFileOperations = {
      mkdir: fileSystem.mkdir,
      readFile: fileSystem.readFile,
      async rename() { throw new Error("simulated rename failure"); },
      rm: fileSystem.rm,
      stat: fileSystem.stat,
      writeFile: fileSystem.writeFile,
    };
    const failingRenameStore = createPrinterConfigurationStore(
      createFilePrinterConfigurationStorage(directory, failingRenameOperations),
      () => timestamp,
    );
    await assert.rejects(
      failingRenameStore.save({ printerId: printerA.identity.id, paperWidth: "58mm" }),
      /simulated rename failure/,
    );
    assert.deepEqual(await restartedStore.read(), { state: "configured", configuration: replacement });
    assert.deepEqual((await fileSystem.readdir(directory)).filter((file) => file.endsWith(".tmp")), []);

    // Concurrent service saves are FIFO by invocation, including fresh validation.
    let discoveryCall = 0;
    const concurrentService = createPrinterConfigurationService(
      createPrinterConfigurationStore(createFilePrinterConfigurationStorage(directory), () => timestamp),
      {
        async discover() {
          discoveryCall += 1;
          if (discoveryCall === 1) await new Promise((resolve) => setTimeout(resolve, 25));
          return mapPrinterDiscovery([
            { name: "Receipt_Queue_A", displayName: "Front counter printer", options: {} },
            { name: "Receipt_Queue_B", displayName: "Back counter printer", options: {} },
          ], timestamp);
        },
      },
    );
    const [concurrentFirst, concurrentSecond] = await Promise.all([
      concurrentService.save({ printerId: printerA.identity.id, paperWidth: "58mm" }),
      concurrentService.save({ printerId: printerB.identity.id, paperWidth: "80mm" }),
    ]);
    assert.equal(concurrentFirst.printerId, printerA.identity.id);
    assert.equal(concurrentSecond.printerId, printerB.identity.id);
    assert.deepEqual(await restartedStore.read(), {
      state: "configured",
      configuration: concurrentSecond,
    }, "the later save call should win after the earlier write completes");
    assert.equal(discoveryCall, 2);
  } finally {
    await fileSystem.rm(directory, { recursive: true, force: true });
  }
}

async function ipcAuthorizationAndValidationTests() {
  let serialized: string | null = null;
  let writeCount = 0;
  let latestDiscovery: PrinterDiscoveryResponse = printerAResult;
  let discoveryCalls = 0;
  const store = createPrinterConfigurationStore({
    async read() { return serialized; },
    async write(value) { serialized = value; writeCount += 1; },
  }, () => timestamp);
  const configuration = createPrinterConfigurationService(store, {
    async discover() { discoveryCalls += 1; return latestDiscovery; },
  });

  const saved = await configuration.save({ printerId: printerA.identity.id, paperWidth: "80mm" });
  assert.equal(writeCount, 1);
  assert.deepEqual(await configuration.read(), { state: "configured", configuration: saved });
  assert.equal(validatePrinterConfiguration({ ...saved, version: 99 }), null);
  assert.equal(validatePrinterConfiguration({ ...saved, paperWidth: "100mm" }), null);
  assert.equal(validatePrinterConfiguration({ ...saved, printerId: "C:\\printer" }), null);
  assert.equal(validatePrinterConfigurationInput({ printerId: "not-an-id", paperWidth: "58mm" }), null);
  assert.equal(validatePrinterConfigurationInput({ printerId: printerA.identity.id, paperWidth: "100mm" }), null);

  const removed: PrinterDiscoveryResponse = mapPrinterDiscovery([], timestamp);
  const renamed = mapPrinterDiscovery([
    { name: "Receipt_Queue_A_Renamed", displayName: "Front counter printer", options: {} },
  ], timestamp);
  assert.equal(findConfiguredPrinter(saved, removed), null);
  assert.equal(findConfiguredPrinter(saved, renamed), null);

  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const registrar = {
    handle(channel: string, handler: (...args: unknown[]) => unknown) { handlers.set(channel, handler); },
  };
  const discoveryService: PrinterDiscoveryService = {
    async discover() { return latestDiscovery; },
    getStatus: () => ({ state: "complete", discoveredAt: timestamp, deviceCount: 1, skippedCount: 0 }),
  };
  // This fixture models the authenticated server context fetched by Electron main.
  // No permission array is accepted from the IPC event or save payload.
  const authenticatedSession = { permissions: ["settings.view"] };
  const authorization = {
    async canReadConfiguration() {
      return authenticatedSession.permissions.includes("settings.view") ||
        authenticatedSession.permissions.includes("settings.manage");
    },
    async authorizeSave() {
      return authenticatedSession.permissions.includes("settings.manage")
        ? async (commit: () => Promise<PrinterConfiguration>) => commit()
        : null;
    },
  };
  const trustedSender = {};
  registerPrinterIpcHandlers(
    registrar as never,
    discoveryService,
    configuration,
    authorization,
    (event) => event.sender === trustedSender,
  );
  const event = { sender: trustedSender };
  const saveHandler = handlers.get(PRINTER_IPC_CHANNELS.configSave)!;
  const readHandler = handlers.get(PRINTER_IPC_CHANNELS.configRead)!;

  const viewRead = await Promise.resolve(readHandler(event));
  assert.equal((viewRead as { ok: boolean }).ok, true, "settings.view can read saved configuration");
  const writesBeforeDeniedAttempt = writeCount;
  const discoveryBeforeDeniedAttempt = discoveryCalls;
  const viewSave = await Promise.resolve(saveHandler(event, {
    printerId: printerB.identity.id,
    paperWidth: "58mm",
  }));
  assert.deepEqual(viewSave, {
    ok: false,
    error: {
      code: "PERMISSION_DENIED",
      message: "You do not have permission to change printer settings.",
      outcome: "rejected",
    },
  });
  assert.equal(writeCount, writesBeforeDeniedAttempt);
  assert.equal(discoveryCalls, discoveryBeforeDeniedAttempt);

  authenticatedSession.permissions = ["settings.manage"];
  const manageRead = await Promise.resolve(readHandler(event));
  assert.equal((manageRead as { ok: boolean }).ok, true, "settings.manage can read configuration");

  latestDiscovery = removed;
  const writesBeforeStaleAttempt = writeCount;
  const staleSave = await Promise.resolve(saveHandler(event, {
    printerId: saved.printerId,
    paperWidth: "58mm",
  })) as { ok: boolean; error?: { code: string; message: string } };
  assert.equal(staleSave.ok, false, "stale IDs are rejected through the registered IPC handler");
  assert.equal(staleSave.error?.code, "DEVICE_UNAVAILABLE");
  assert.equal(staleSave.error?.message, "The selected hardware device is unavailable.");
  assert.equal(writeCount, writesBeforeStaleAttempt);

  latestDiscovery = printerBResult;
  const manageSave = await Promise.resolve(saveHandler(event, {
    printerId: printerB.identity.id,
    paperWidth: "58mm",
  })) as { ok: boolean; data?: { printerId: string; paperWidth: string; version: number; updatedAt: string } };
  assert.equal(manageSave.ok, true, "settings.manage can save configuration");
  assert.deepEqual(manageSave.data, {
    printerId: printerB.identity.id,
    paperWidth: "58mm",
    version: 1,
    updatedAt: timestamp,
  });

  const invalidInput = await Promise.resolve(saveHandler(event, {
    printerId: printerB.identity.id,
    paperWidth: "100mm",
  })) as { ok: boolean; error?: { code: string } };
  assert.equal(invalidInput.ok, false);
  assert.equal(invalidInput.error?.code, "INVALID_CONFIGURATION");
  const extraInput = await Promise.resolve(saveHandler(event, {
    printerId: printerB.identity.id,
    paperWidth: "58mm",
    path: "C:\\arbitrary",
  })) as { ok: boolean };
  assert.equal(extraInput.ok, false);
  const extraReadArgument = await Promise.resolve(readHandler(event, "unexpected")) as { ok: boolean };
  assert.equal(extraReadArgument.ok, false);
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

function registerSessionBoundSave(
  lifecycle: ReturnType<typeof createMainSessionLifecycle>,
  loadPermissions: (token: string) => Promise<readonly string[] | null>,
  discover: () => Promise<PrinterDiscoveryResponse>,
  write: (serialized: string) => Promise<void>,
) {
  let serialized: string | null = null;
  const store = createPrinterConfigurationStore({
    async read() { return serialized; },
    async write(value) { await write(value); serialized = value; },
  }, () => timestamp);
  const configuration = createPrinterConfigurationService(store, { discover });
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const registrar = { handle(channel: string, handler: (...args: unknown[]) => unknown) { handlers.set(channel, handler); } };
  const authorization = {
    async canReadConfiguration() {
      return Boolean(await lifecycle.authorize(
        ["settings.view", "settings.manage"],
        loadPermissions,
      ));
    },
    async authorizeSave() {
      const session = await lifecycle.authorize("settings.manage", loadPermissions);
      return session
        ? (commit: () => Promise<PrinterConfiguration>) => lifecycle.commitIfCurrent(session, commit)
        : null;
    },
  };
  const sender = {};
  registerPrinterIpcHandlers(
    registrar as never,
    { discover, getStatus: () => ({ state: "not-run", discoveredAt: null, deviceCount: 0, skippedCount: 0 }) },
    configuration,
    authorization,
    (event) => event.sender === sender,
  );
  return {
    save: handlers.get(PRINTER_IPC_CHANNELS.configSave)!,
    event: { sender },
  };
}

async function sessionLifecycleRaceTests() {
  const discoveryForBoth = async () => mapPrinterDiscovery([
    { name: "Receipt_Queue_A", displayName: "Front counter printer", options: {} },
    { name: "Receipt_Queue_B", displayName: "Back counter printer", options: {} },
  ], timestamp);

  // Permission lookup starts with the old token; logout invalidates it before it responds.
  {
    const lifecycle = createMainSessionLifecycle("old-session");
    const lookupStarted = deferred<void>();
    const permissionResponse = deferred<readonly string[] | null>();
    let writes = 0;
    const registered = registerSessionBoundSave(
      lifecycle,
      async (token) => {
        assert.equal(token, "old-session");
        lookupStarted.resolve();
        return permissionResponse.promise;
      },
      discoveryForBoth,
      async () => { writes += 1; },
    );
    const pendingSave = Promise.resolve(registered.save(registered.event, {
      printerId: printerA.identity.id, paperWidth: "58mm",
    }));
    await lookupStarted.promise;
    await lifecycle.invalidate();
    permissionResponse.resolve(["settings.manage"]);
    const result = await pendingSave as { ok: boolean; error?: { code: string } };
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, "PERMISSION_DENIED");
    assert.equal(writes, 0);
  }

  // Logout during discovery invalidates the permit before persistence is reached.
  {
    const lifecycle = createMainSessionLifecycle("session-a");
    const discoveryStarted = deferred<void>();
    const releaseDiscovery = deferred<PrinterDiscoveryResponse>();
    let writes = 0;
    const registered = registerSessionBoundSave(
      lifecycle,
      async () => ["settings.manage"],
      async () => { discoveryStarted.resolve(); return releaseDiscovery.promise; },
      async () => { writes += 1; },
    );
    const pendingSave = Promise.resolve(registered.save(registered.event, {
      printerId: printerA.identity.id, paperWidth: "58mm",
    }));
    await discoveryStarted.promise;
    await lifecycle.invalidate();
    releaseDiscovery.resolve(await discoveryForBoth());
    const result = await pendingSave as { ok: boolean; error?: { code: string } };
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, "PERMISSION_DENIED");
    assert.equal(writes, 0);
  }

  // A successful login/account switch before the old save's commit also invalidates it.
  {
    const lifecycle = createMainSessionLifecycle("session-a");
    const discoveryStarted = deferred<void>();
    const releaseDiscovery = deferred<PrinterDiscoveryResponse>();
    let writes = 0;
    const registered = registerSessionBoundSave(
      lifecycle,
      async (token) => token === "session-a" ? ["settings.manage"] : ["settings.manage"],
      async () => { discoveryStarted.resolve(); return releaseDiscovery.promise; },
      async () => { writes += 1; },
    );
    const pendingSave = Promise.resolve(registered.save(registered.event, {
      printerId: printerA.identity.id, paperWidth: "58mm",
    }));
    await discoveryStarted.promise;
    await lifecycle.replaceToken("session-b");
    releaseDiscovery.resolve(await discoveryForBoth());
    const result = await pendingSave as { ok: boolean; error?: { code: string } };
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, "PERMISSION_DENIED");
    assert.equal(writes, 0);

    const newSession = registerSessionBoundSave(
      lifecycle,
      async (token) => token === "session-b" ? ["settings.manage"] : null,
      discoveryForBoth,
      async () => { writes += 1; },
    );
    const newSave = await Promise.resolve(newSession.save(newSession.event, {
      printerId: printerB.identity.id, paperWidth: "80mm",
    })) as { ok: boolean };
    assert.equal(newSave.ok, true);
    assert.equal(writes, 1, "a new authenticated session can save after invalidation");
  }

  // Once the commit lock is acquired, logout waits for persistence to finish.
  {
    const lifecycle = createMainSessionLifecycle("session-a");
    const writeStarted = deferred<void>();
    const releaseWrite = deferred<void>();
    const registered = registerSessionBoundSave(
      lifecycle,
      async () => ["settings.manage"],
      discoveryForBoth,
      async () => { writeStarted.resolve(); await releaseWrite.promise; },
    );
    const pendingSave = Promise.resolve(registered.save(registered.event, {
      printerId: printerA.identity.id, paperWidth: "58mm",
    }));
    await writeStarted.promise;
    let logoutFinished = false;
    const logout = lifecycle.invalidate().then(() => { logoutFinished = true; });
    assert.equal(logoutFinished, false, "logout waits after a save crosses the commit point");
    releaseWrite.resolve();
    const result = await pendingSave as { ok: boolean };
    await logout;
    assert.equal(result.ok, true, "the save that acquired the commit lock first completes");
    assert.equal(lifecycle.currentToken(), null);
  }

  // A rejected save does not poison the IPC FIFO queue.
  {
    const lifecycle = createMainSessionLifecycle("session-a");
    let maySave = false;
    let writes = 0;
    const registered = registerSessionBoundSave(
      lifecycle,
      async () => maySave ? ["settings.manage"] : [],
      discoveryForBoth,
      async () => { writes += 1; },
    );
    const rejected = await Promise.resolve(registered.save(registered.event, {
      printerId: printerA.identity.id, paperWidth: "58mm",
    })) as { ok: boolean };
    assert.equal(rejected.ok, false);
    maySave = true;
    const accepted = await Promise.resolve(registered.save(registered.event, {
      printerId: printerB.identity.id, paperWidth: "80mm",
    })) as { ok: boolean };
    assert.equal(accepted.ok, true);
    assert.equal(writes, 1);
  }
}

async function printerAuthorizationTimeoutTests() {
  const timeoutState: { signal?: AbortSignal } = {};
  const timedOut = await requestPrinterPermissions(
    "http://127.0.0.1:4317",
    "session-token",
    async (_url, init) => {
      timeoutState.signal = init.signal as AbortSignal;
      return new Promise<Response>(() => undefined);
    },
    5,
  );
  assert.equal(timedOut, null);
  assert.equal(timeoutState.signal?.aborted, true, "timeout aborts the underlying fetch request");

  assert.equal(await requestPrinterPermissions(
    "http://127.0.0.1:4317", "token", async () => { throw new TypeError("server unavailable"); }, 100,
  ), null, "server/network failure fails closed");
  assert.equal(await requestPrinterPermissions(
    "http://127.0.0.1:4317", "token", async () => { throw new DOMException("aborted", "AbortError"); }, 100,
  ), null, "an aborted request fails closed");

  const permissions = await requestPrinterPermissions(
    "http://127.0.0.1:4317",
    "new-token",
    async (url, init) => {
      assert.equal(url, "http://127.0.0.1:4317/api/auth/me");
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer new-token");
      return new Response(JSON.stringify({ permissions: ["settings.manage"] }), { status: 200 });
    },
    100,
  );
  assert.deepEqual(permissions, ["settings.manage"], "a later authorization request can succeed after timeout");
  assert.equal(await requestPrinterPermissions(
    "http://127.0.0.1:4317", "token", async () => new Response("not json", { status: 200 }), 100,
  ), null, "invalid success responses fail closed");
}

async function main() {
  await filesystemPersistenceTests();
  await ipcAuthorizationAndValidationTests();
  await sessionLifecycleRaceTests();
  await printerAuthorizationTimeoutTests();
  assert.equal(printerA.availability, "unknown");
  assert.equal(printerA.defaultStatus, "unknown");
  assert.equal(printerA.queueAcceptance, "unknown");
  assert.equal(printerA.capabilities.statusReporting.status, "unknown");
  assert.equal(printerA.capabilities.paperWidths.status, "unknown");
  assert.equal(printerB.availability, "unknown");
  console.log("PASS: printer configuration tests");
}

void main();
