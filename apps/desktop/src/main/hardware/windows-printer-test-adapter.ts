import { randomUUID } from "node:crypto";
import {
  HardwareError,
  PAPER_WIDTH_PROFILES,
  type DefinitePrintError,
  type HardwareErrorInfo,
  type PrinterPaperWidth,
  type PrintJobResult,
  type TestPrintInput,
  type UnknownPrintError,
} from "../../../../../packages/hardware-core/src/index";
import {
  reconstructSafeHardwareError,
  resolveInstalledPrinterQueue,
  type PrinterQueueSource,
} from "./printer-discovery";
import { createDiagnosticTestPrintDocument } from "./test-print-document";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PRINTER_ID_PATTERN = /^windows-printer-queue:[a-f0-9]{64}$/;

export type PrinterTestPrintCommitGuard = <T>(
  submit: () => Promise<T>,
) => Promise<T>;

export type WindowsPrintSubmission =
  | { status: "accepted"; acceptedAt: string }
  | { status: "failed"; failedAt: string }
  | { status: "outcome-unknown"; observedAt: string };

export interface WindowsPrinterSubmissionPort {
  submit(input: {
    systemName: string;
    paperWidth: PrinterPaperWidth;
    html: string;
  }): Promise<WindowsPrintSubmission>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isoNow(now: () => string): string {
  const value = now();
  return typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
    ? value
    : new Date().toISOString();
}

export function validateTestPrintInput(value: unknown): TestPrintInput | null {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 4 ||
    !["requestId", "attemptId", "printerId", "paperWidth"].every(
      (key) => key in value,
    ) ||
    typeof value.requestId !== "string" ||
    !UUID_PATTERN.test(value.requestId) ||
    typeof value.attemptId !== "string" ||
    !UUID_PATTERN.test(value.attemptId) ||
    typeof value.printerId !== "string" ||
    !PRINTER_ID_PATTERN.test(value.printerId) ||
    (value.paperWidth !== "58mm" && value.paperWidth !== "80mm")
  )
    return null;
  return {
    requestId: value.requestId,
    attemptId: value.attemptId,
    printerId: value.printerId,
    paperWidth: value.paperWidth,
  };
}

function failed(
  input: TestPrintInput,
  code:
    | "DEVICE_UNAVAILABLE"
    | "INVALID_CONFIGURATION"
    | "UNSUPPORTED_CAPABILITY"
    | "PRINT_REJECTED",
  failedAt: string,
): PrintJobResult {
  return {
    requestId: input.requestId,
    attemptId: input.attemptId,
    printerId: input.printerId,
    status: "failed",
    failedAt,
    error: new HardwareError(
      code,
      "not-started",
    ).toInfo() as DefinitePrintError,
  };
}

function unknown(input: TestPrintInput, observedAt: string): PrintJobResult {
  return {
    requestId: input.requestId,
    attemptId: input.attemptId,
    printerId: input.printerId,
    status: "outcome-unknown",
    observedAt,
    error: new HardwareError(
      "OUTCOME_UNKNOWN",
      "unknown",
    ).toInfo() as UnknownPrintError,
  };
}

function isIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/** Reconstructs only the states this Windows API adapter can honestly report. */
export function validateWindowsTestPrintResult(
  value: unknown,
  expected: TestPrintInput,
): PrintJobResult | null {
  if (
    !isRecord(value) ||
    value.requestId !== expected.requestId ||
    value.attemptId !== expected.attemptId ||
    value.printerId !== expected.printerId
  )
    return null;

  const base = {
    requestId: expected.requestId,
    attemptId: expected.attemptId,
    printerId: expected.printerId,
  };
  if (
    value.status === "accepted" &&
    value.acceptedBy === "adapter" &&
    isIsoTimestamp(value.acceptedAt)
  ) {
    return {
      ...base,
      status: "accepted",
      acceptedBy: "adapter",
      acceptedAt: value.acceptedAt,
    };
  }

  if (
    value.status === "failed" &&
    isIsoTimestamp(value.failedAt) &&
    isRecord(value.error) &&
    value.error.outcome !== "unknown"
  ) {
    const safe = reconstructSafeHardwareError(value.error);
    if (
      safe.outcome === "unknown" ||
      safe.code === "OUTCOME_UNKNOWN" ||
      safe.code === "HARDWARE_ERROR_UNKNOWN"
    )
      return null;
    return {
      ...base,
      status: "failed",
      failedAt: value.failedAt,
      error: safe as DefinitePrintError,
    };
  }

  if (
    value.status === "outcome-unknown" &&
    isIsoTimestamp(value.observedAt) &&
    isRecord(value.error) &&
    value.error.outcome === "unknown"
  ) {
    const safe: HardwareErrorInfo = reconstructSafeHardwareError(value.error);
    if (
      safe.outcome !== "unknown" ||
      (safe.code !== "OUTCOME_UNKNOWN" &&
        safe.code !== "HARDWARE_ERROR_UNKNOWN")
    )
      return null;
    return {
      ...base,
      status: "outcome-unknown",
      observedAt: value.observedAt,
      error: safe as UnknownPrintError,
    };
  }
  return null;
}

/** Test-print-only queue adapter. It never retries a submission. */
export function createWindowsPrinterTestAdapter(
  source: PrinterQueueSource,
  submissionPort: WindowsPrinterSubmissionPort,
  now: () => string = () => new Date().toISOString(),
) {
  return {
    async testPrint(
      rawInput: unknown,
      commitGuard?: PrinterTestPrintCommitGuard,
    ): Promise<PrintJobResult> {
      const input = validateTestPrintInput(rawInput);
      if (!input) throw new HardwareError("INVALID_CONFIGURATION", "rejected");

      const observedAt = isoNow(now);
      let printers: unknown;
      try {
        printers = await source.getPrinters();
      } catch {
        return failed(input, "DEVICE_UNAVAILABLE", observedAt);
      }
      const resolved = resolveInstalledPrinterQueue(
        printers,
        input.printerId,
        observedAt,
      );
      if (!resolved || resolved.printer.queueAcceptance === "not-accepting") {
        return failed(input, "DEVICE_UNAVAILABLE", observedAt);
      }

      let html: string;
      try {
        html = createDiagnosticTestPrintDocument(
          resolved.printer.identity.displayName,
          input.paperWidth,
          observedAt,
        );
      } catch {
        return failed(input, "INVALID_CONFIGURATION", observedAt);
      }

      const submitOnce = async (): Promise<WindowsPrintSubmission> => {
        try {
          return await submissionPort.submit({
            systemName: resolved.systemName,
            paperWidth: input.paperWidth,
            html,
          });
        } catch {
          // Once submit is invoked, a thrown native/adapter error is ambiguous.
          return { status: "outcome-unknown", observedAt: isoNow(now) };
        }
      };

      // The lifecycle guard runs only after fresh discovery and immediately around submission.
      const result = commitGuard
        ? await commitGuard(submitOnce)
        : await submitOnce();
      if (result.status === "accepted" && isIsoTimestamp(result.acceptedAt)) {
        return {
          requestId: input.requestId,
          attemptId: input.attemptId,
          printerId: input.printerId,
          status: "accepted",
          acceptedBy: "adapter",
          acceptedAt: result.acceptedAt,
        };
      }
      if (result.status === "failed" && isIsoTimestamp(result.failedAt)) {
        return failed(input, "PRINT_REJECTED", result.failedAt);
      }
      return unknown(input, isoNow(now));
    },
  };
}

export interface ElectronPrintWindow {
  loadURL(url: string): Promise<void>;
  isDestroyed(): boolean;
  destroy(): void;
  once(event: "closed", listener: () => void): unknown;
  webContents: {
    print(
      options: Electron.WebContentsPrintOptions,
      callback: (success: boolean, failureReason: string) => void,
    ): void;
  };
}

/** Uses Electron's installed-queue print API with no raw commands or default-printer fallback. */
export function createElectronPrinterSubmissionPort(
  createWindow: () => ElectronPrintWindow,
  now: () => string = () => new Date().toISOString(),
  timeoutMs = 20_000,
  loadTimeoutMs = 10_000,
): WindowsPrinterSubmissionPort {
  return {
    async submit({ systemName, paperWidth, html }) {
      if (
        !Number.isFinite(timeoutMs) ||
        timeoutMs <= 0 ||
        !Number.isFinite(loadTimeoutMs) ||
        loadTimeoutMs <= 0
      ) {
        return { status: "failed", failedAt: isoNow(now) };
      }

      let printWindow: ElectronPrintWindow;

      try {
        printWindow = createWindow();
      } catch {
        return { status: "failed", failedAt: isoNow(now) };
      }

      let settled = false;
      let phase: "loading" | "printing" | "finished" = "loading";
      let resolveResult!: (result: WindowsPrintSubmission) => void;
      let loadTimer: ReturnType<typeof setTimeout> | undefined;
      let printTimer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = () => {
        if (loadTimer !== undefined) clearTimeout(loadTimer);
        if (printTimer !== undefined) clearTimeout(printTimer);

        try {
          if (!printWindow.isDestroyed()) printWindow.destroy();
        } catch {
          // Cleanup failure cannot change the normalized result.
        }
      };

      const finish = (result: WindowsPrintSubmission) => {
        if (settled) return;

        settled = true;
        phase = "finished";
        cleanup();
        resolveResult(result);
      };

      const failBeforeSubmission = () => {
        finish({
          status: "failed",
          failedAt: isoNow(now),
        });
      };

      const markUnknown = () => {
        finish({
          status: "outcome-unknown",
          observedAt: isoNow(now),
        });
      };

      const resultPromise = new Promise<WindowsPrintSubmission>((resolve) => {
        resolveResult = resolve;
      });

      try {
        // Register immediately so closing during loading is detected.
        printWindow.once("closed", () => {
          if (phase === "loading") {
            failBeforeSubmission();
          } else if (phase === "printing") {
            markUnknown();
          }
        });

        loadTimer = setTimeout(() => {
          if (phase === "loading") failBeforeSubmission();
        }, loadTimeoutMs);

        // Do not allow a late loadURL resolution to initiate printing.
        void printWindow
          .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
          .then(() => {
            if (settled || phase !== "loading") return;

            if (printWindow.isDestroyed()) {
              failBeforeSubmission();
              return;
            }

            if (loadTimer !== undefined) {
              clearTimeout(loadTimer);
              loadTimer = undefined;
            }

            phase = "printing";

            const width =
              PAPER_WIDTH_PROFILES[paperWidth].nominalWidthMillimeters * 1_000;

            printTimer = setTimeout(markUnknown, timeoutMs);

            try {
              printWindow.webContents.print(
                {
                  silent: true,
                  deviceName: systemName,
                  printBackground: false,
                  color: false,
                  copies: 1,
                  margins: { marginType: "none" },
                  pageSize: { width, height: 80_000 },
                  usePrinterDefaultPageSize: false,
                },
                (success) => {
                  if (settled || phase !== "printing") return;

                  finish(
                    success
                      ? {
                          status: "accepted",
                          acceptedAt: isoNow(now),
                        }
                      : {
                          status: "outcome-unknown",
                          observedAt: isoNow(now),
                        },
                  );
                },
              );
            } catch {
              // Print invocation has begun, so the outcome is ambiguous.
              markUnknown();
            }
          })
          .catch(() => {
            if (!settled && phase === "loading") {
              failBeforeSubmission();
            }
          });
      } catch {
        failBeforeSubmission();
      }

      return resultPromise;
    },
  };
}
