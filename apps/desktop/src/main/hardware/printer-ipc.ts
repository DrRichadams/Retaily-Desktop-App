import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  HardwareError,
  normalizeHardwareError,
  type HardwareErrorInfo,
} from "../../../../../packages/hardware-core/src/index";
import {
  reconstructSafeHardwareError,
  validatePrinterDiscoveryResponse,
  validatePrinterDiscoveryStatus,
  type PrinterDiscoveryResponse,
  type PrinterDiscoveryStatus,
} from "./printer-discovery";
import {
  validatePrinterConfiguration,
  validatePrinterConfigurationInput,
  validatePrinterConfigurationReadResult,
  type PrinterConfigurationCommitGuard,
  type PrinterConfiguration,
  type PrinterConfigurationReadResult,
} from "./printer-configuration";
import { SessionAuthorizationExpired } from "../session-lifecycle";
import type { PrintJobResult, TestPrintInput } from "../../../../../packages/hardware-core/src/index";
import {
  validateWindowsTestPrintResult,
  type PrinterTestPrintCommitGuard,
} from "./windows-printer-test-adapter";

export const PRINTER_IPC_CHANNELS = {
  discover: "hardware:printers:discover",
  status: "hardware:printers:status",
  configRead: "hardware:printers:config:read",
  configSave: "hardware:printers:config:save",
  testPrint: "hardware:printers:test-print",
} as const;

export type PrinterIpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: PrinterIpcError };

export type PrinterIpcError = HardwareErrorInfo | {
  code: "PERMISSION_DENIED";
  message: "You do not have permission to change printer settings.";
  outcome: "rejected";
};

export interface PrinterDiscoveryService {
  discover(): Promise<PrinterDiscoveryResponse>;
  getStatus(): PrinterDiscoveryStatus;
}

export interface PrinterConfigurationIpcService {
  read(): Promise<PrinterConfigurationReadResult>;
  save(input: unknown, commitGuard?: PrinterConfigurationCommitGuard): Promise<PrinterConfiguration>;
}

/** Reads authorization from the main process's authenticated session context. */
export interface PrinterConfigurationAuthorization {
  canReadConfiguration(): Promise<boolean>;
  authorizeSave(): Promise<PrinterConfigurationCommitGuard | null>;
}

export function isTrustedPrinterIpcSender(
  event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame">,
  expectedSender: unknown,
  developmentRendererUrl: string | undefined,
  packagedRendererPath: string,
): boolean {
  if (event.sender !== expectedSender || !event.senderFrame ||
      event.senderFrame.top !== event.senderFrame) {
    return false;
  }

  try {
    const actual = new URL(event.senderFrame.url);
    if (developmentRendererUrl) {
      const expected = new URL(developmentRendererUrl);
      return (expected.protocol === "http:" || expected.protocol === "https:") &&
        actual.origin === expected.origin && actual.pathname === expected.pathname;
    }

    if (actual.protocol !== "file:") return false;
    // Avoid path traversal or URL-encoded lookalikes in file origins.
    const actualPath = path.resolve(fileURLToPath(actual)).replaceAll("/", "\\").toLowerCase();
    const expectedPath = path.resolve(packagedRendererPath).replaceAll("/", "\\").toLowerCase();
    return actualPath === expectedPath;
  } catch {
    return false;
  }
}

function invalidIpcPayload() {
  return {
    ok: false as const,
    error: new HardwareError("INVALID_CONFIGURATION", "rejected").toInfo(),
  };
}

function permissionDenied() {
  return {
    ok: false as const,
    error: {
      code: "PERMISSION_DENIED" as const,
      message: "You do not have permission to change printer settings." as const,
      outcome: "rejected" as const,
    },
  };
}

/** Fixed channels only; sender, arguments, and service output are checked at runtime. */
export function registerPrinterIpcHandlers(
  ipc: Pick<IpcMain, "handle">,
  service: PrinterDiscoveryService,
  configuration: PrinterConfigurationIpcService,
  authorization: PrinterConfigurationAuthorization,
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
): void {
  let configurationSaveQueue: Promise<void> = Promise.resolve();

  ipc.handle(PRINTER_IPC_CHANNELS.discover, async (event, ...args) => {
    if (!isTrustedSender(event) || args.length !== 0) return invalidIpcPayload();
    try {
      const response: unknown = await service.discover();
      const safe = validatePrinterDiscoveryResponse(response);
      return safe
        ? { ok: true, data: safe } satisfies PrinterIpcResult<PrinterDiscoveryResponse>
        : invalidIpcPayload();
    } catch {
      return { ok: false, error: normalizeHardwareError(new Error("Printer discovery failed")) };
    }
  });

  ipc.handle(PRINTER_IPC_CHANNELS.status, async (event, ...args) => {
    if (!isTrustedSender(event) || args.length !== 0) return invalidIpcPayload();
    try {
      const response: unknown = service.getStatus();
      const safe = validatePrinterDiscoveryStatus(response);
      return safe
        ? { ok: true, data: safe } satisfies PrinterIpcResult<PrinterDiscoveryStatus>
        : invalidIpcPayload();
    } catch {
      return { ok: false, error: normalizeHardwareError(new Error("Printer status unavailable")) };
    }
  });

  ipc.handle(PRINTER_IPC_CHANNELS.configRead, async (event, ...args) => {
    if (!isTrustedSender(event) || args.length !== 0) return invalidIpcPayload();
    let authorized = false;
    try {
      authorized = await authorization.canReadConfiguration();
    } catch {
      authorized = false;
    }
    if (!authorized) return permissionDenied();
    try {
      const response: unknown = await configuration.read();
      const safe = validatePrinterConfigurationReadResult(response);
      return safe
        ? { ok: true, data: safe } satisfies PrinterIpcResult<PrinterConfigurationReadResult>
        : invalidIpcPayload();
    } catch {
      return { ok: false, error: normalizeHardwareError(new Error("Printer configuration unavailable")) };
    }
  });

  ipc.handle(PRINTER_IPC_CHANNELS.configSave, (event, ...args) => {
    if (!isTrustedSender(event)) return Promise.resolve(invalidIpcPayload());
    if (args.length !== 1) return Promise.resolve(invalidIpcPayload());

    const operation = configurationSaveQueue.then(async () => {
      const input = validatePrinterConfigurationInput(args[0]);
      if (!input) return invalidIpcPayload();

      let commitGuard: PrinterConfigurationCommitGuard | null = null;
      try {
        commitGuard = await authorization.authorizeSave();
      } catch {
        commitGuard = null;
      }
      if (!commitGuard) return permissionDenied();

      try {
        const response: unknown = await configuration.save(input, commitGuard);
        const safe = validatePrinterConfiguration(response);
        return safe
          ? { ok: true, data: safe } satisfies PrinterIpcResult<PrinterConfiguration>
          : invalidIpcPayload();
      } catch (error) {
        if (error instanceof SessionAuthorizationExpired) return permissionDenied();
        return { ok: false, error: normalizeHardwareError(error) };
      }
    });
    // Queue from handler invocation through authorization, discovery and commit.
    configurationSaveQueue = operation.then(() => undefined, () => undefined);
    return operation;
  });
}

export interface PrinterTestPrintService {
  testPrint(input: unknown, commitGuard?: PrinterTestPrintCommitGuard): Promise<PrintJobResult>;
}

export interface PrinterTestPrintAuthorization {
  authorizeTestPrint(): Promise<PrinterTestPrintCommitGuard | null>;
}

function unknownTestPrintResult(input: TestPrintInput): PrintJobResult {
  return {
    requestId: input.requestId,
    attemptId: input.attemptId,
    printerId: input.printerId,
    status: "outcome-unknown",
    observedAt: new Date().toISOString(),
    error: new HardwareError("OUTCOME_UNKNOWN", "unknown").toInfo() as Extract<PrintJobResult, {status:"outcome-unknown"}>["error"],
  };
}

/** Fixed, argument-free IPC operation for a settings-manage authorized test print. */
export function registerPrinterTestPrintIpcHandler(
  ipc: Pick<IpcMain, "handle">,
  configuration: PrinterConfigurationIpcService,
  adapter: PrinterTestPrintService,
  authorization: PrinterTestPrintAuthorization,
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
): void {
  let testPrintQueue: Promise<void> = Promise.resolve();

  ipc.handle(PRINTER_IPC_CHANNELS.testPrint, (event, ...args) => {
    if (!isTrustedSender(event)) return Promise.resolve(invalidIpcPayload());
    if (args.length !== 0) return Promise.resolve(invalidIpcPayload());

    const operation = testPrintQueue.then(async () => {
      let commitGuard: PrinterTestPrintCommitGuard | null;
      try {
        commitGuard = await authorization.authorizeTestPrint();
      } catch {
        commitGuard = null;
      }
      if (!commitGuard) return permissionDenied();

      let configurationResult: PrinterConfigurationReadResult;
      try {
        configurationResult = await configuration.read();
      } catch {
        return { ok: false as const, error: new HardwareError("INVALID_CONFIGURATION", "rejected").toInfo() };
      }
      if (configurationResult.state !== "configured") {
        return { ok: false as const, error: new HardwareError("INVALID_CONFIGURATION", "rejected").toInfo() };
      }

      const input: TestPrintInput = {
        requestId: randomUUID(),
        attemptId: randomUUID(),
        printerId: configurationResult.configuration.printerId,
        paperWidth: configurationResult.configuration.paperWidth,
      };
      try {
        const response: unknown = await adapter.testPrint(input, commitGuard);
        const safe = validateWindowsTestPrintResult(response, input);
        return {
          ok: true as const,
          data: safe ?? unknownTestPrintResult(input),
        } satisfies PrinterIpcResult<PrintJobResult>;
      } catch (error) {
        if (error instanceof SessionAuthorizationExpired) return permissionDenied();
        // A failure after entering the adapter is conservatively ambiguous; never retry here.
        return {
          ok: true as const,
          data: unknownTestPrintResult(input),
        } satisfies PrinterIpcResult<PrintJobResult>;
      }
    });
    testPrintQueue = operation.then(() => undefined, () => undefined);
    return operation;
  });
}

/** Exposes only a code/outcome reconstruction for use at other IPC boundaries. */
export function reconstructPrinterIpcError(value: unknown) {
  return reconstructSafeHardwareError(value);
}
