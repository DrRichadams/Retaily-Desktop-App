import * as fileSystem from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  HardwareError,
  PAPER_WIDTH_PROFILES,
  type PrinterPaperWidth,
} from "../../../../../packages/hardware-core/src/index";
import type { PrinterDiscoveryResponse } from "./printer-discovery";

export const PRINTER_CONFIGURATION_VERSION = 1 as const;

export interface PrinterConfiguration {
  version: typeof PRINTER_CONFIGURATION_VERSION;
  printerId: string;
  paperWidth: PrinterPaperWidth;
  updatedAt: string;
}

export type PrinterConfigurationReadResult =
  | { state: "missing" | "invalid"; configuration: null }
  | { state: "configured"; configuration: PrinterConfiguration };

export interface PrinterConfigurationStorage {
  read(): Promise<string | null>;
  write(serializedConfiguration: string): Promise<void>;
}

export interface PrinterConfigurationDiscovery {
  discover(): Promise<PrinterDiscoveryResponse>;
}

export type PrinterConfigurationCommitGuard = (
  commit: () => Promise<PrinterConfiguration>,
) => Promise<PrinterConfiguration>;

export interface PrinterConfigurationFileOperations {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  rename(oldPath: string, newPath: string): Promise<void>;
  rm(path: string, options: { force: true }): Promise<void>;
  stat(path: string): Promise<{ size: number }>;
  writeFile(
    path: string,
    data: string,
    options: { encoding: "utf8"; flag: "wx" },
  ): Promise<void>;
}

export function createFilePrinterConfigurationStorage(
  directory: string,
  operations: PrinterConfigurationFileOperations = fileSystem,
): PrinterConfigurationStorage {
  const targetPath = path.join(directory, "printer-configuration.json");

  return {
    async read() {
      try {
        const fileInfo = await operations.stat(targetPath);
        if (fileInfo.size > 4096) throw new Error("Printer configuration file is too large.");
        return await operations.readFile(targetPath, "utf8");
      } catch (error) {
        if (isRecord(error) && error.code === "ENOENT") return null;
        throw error;
      }
    },
    async write(serializedConfiguration) {
      await operations.mkdir(directory, { recursive: true });
      const temporaryPath = `${targetPath}.${randomUUID()}.tmp`;
      try {
        await operations.writeFile(temporaryPath, serializedConfiguration, { encoding: "utf8", flag: "wx" });
        await operations.rename(temporaryPath, targetPath);
      } catch (error) {
        await operations.rm(temporaryPath, { force: true }).catch(() => undefined);
        throw error;
      }
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

export function validatePrinterConfiguration(value: unknown): PrinterConfiguration | null {
  if (!isRecord(value) || Object.keys(value).length !== 4 ||
      !["version", "printerId", "paperWidth", "updatedAt"].every((key) => key in value) ||
      value.version !== PRINTER_CONFIGURATION_VERSION ||
      typeof value.printerId !== "string" ||
      !/^windows-printer-queue:[a-f0-9]{64}$/.test(value.printerId) ||
      typeof value.paperWidth !== "string" ||
      !Object.keys(PAPER_WIDTH_PROFILES).includes(value.paperWidth) ||
      !isIsoTimestamp(value.updatedAt)) return null;

  return {
    version: PRINTER_CONFIGURATION_VERSION,
    printerId: value.printerId,
    paperWidth: value.paperWidth as PrinterPaperWidth,
    updatedAt: value.updatedAt,
  };
}

export function validatePrinterConfigurationInput(value: unknown):
  { printerId: string; paperWidth: PrinterPaperWidth } | null {
  if (!isRecord(value) || Object.keys(value).length !== 2 ||
      !["printerId", "paperWidth"].every((key) => key in value) ||
      typeof value.printerId !== "string" ||
      !/^windows-printer-queue:[a-f0-9]{64}$/.test(value.printerId) ||
      typeof value.paperWidth !== "string" ||
      !Object.keys(PAPER_WIDTH_PROFILES).includes(value.paperWidth)) return null;

  return {
    printerId: value.printerId,
    paperWidth: value.paperWidth as PrinterPaperWidth,
  };
}

export function validatePrinterConfigurationReadResult(value: unknown): PrinterConfigurationReadResult | null {
  if (!isRecord(value) || !["missing", "invalid", "configured"].includes(String(value.state))) return null;
  if (value.state === "missing" || value.state === "invalid") {
    return value.configuration === null
      ? { state: value.state, configuration: null }
      : null;
  }
  const configuration = validatePrinterConfiguration(value.configuration);
  return configuration ? { state: "configured", configuration } : null;
}

export function createPrinterConfigurationStore(
  storage: PrinterConfigurationStorage,
  now: () => string = () => new Date().toISOString(),
) {
  let saveQueue: Promise<void> = Promise.resolve();

  return {
    async read(): Promise<PrinterConfigurationReadResult> {
      const serialized = await storage.read();
      if (serialized === null) return { state: "missing", configuration: null };
      let parsed: unknown;
      try {
        parsed = JSON.parse(serialized);
      } catch {
        return { state: "invalid", configuration: null };
      }
      const configuration = validatePrinterConfiguration(parsed);
      return configuration
        ? { state: "configured", configuration }
        : { state: "invalid", configuration: null };
    },
    save(input: unknown): Promise<PrinterConfiguration> {
      const operation = saveQueue.then(async () => {
        const validInput = validatePrinterConfigurationInput(input);
        if (!validInput) throw new HardwareError("INVALID_CONFIGURATION", "rejected");
        const configuration = validatePrinterConfiguration({
          version: PRINTER_CONFIGURATION_VERSION,
          ...validInput,
          updatedAt: now(),
        });
        if (!configuration) throw new HardwareError("INVALID_CONFIGURATION", "rejected");
        await storage.write(JSON.stringify(configuration));
        return configuration;
      });
      // FIFO ordering follows save() invocation order. A rejected save does not block later writes.
      saveQueue = operation.then(() => undefined, () => undefined);
      return operation;
    },
  };
}

/** Returns the selected queue only when it appears in this fresh discovery result. */
/** Future print operations must call this again immediately before submission. */
export function findConfiguredPrinter(
  configuration: PrinterConfiguration,
  discovery: PrinterDiscoveryResponse,
) {
  if (discovery.status === "unavailable") return null;
  return discovery.devices.find((printer) => printer.identity.id === configuration.printerId) ?? null;
}

export function createPrinterConfigurationService(
  store: ReturnType<typeof createPrinterConfigurationStore>,
  discovery: PrinterConfigurationDiscovery,
) {
  let saveQueue: Promise<void> = Promise.resolve();

  return {
    async read(): Promise<PrinterConfigurationReadResult> {
      const result = await store.read();
      if (result.state !== "configured") return result;
      // Reconstruct rather than returning storage-parsed objects directly.
      const configuration = validatePrinterConfiguration(result.configuration);
      return configuration
        ? { state: "configured", configuration }
        : { state: "invalid", configuration: null };
    },
    save(
      input: unknown,
      commitGuard?: PrinterConfigurationCommitGuard,
    ): Promise<PrinterConfiguration> {
      const operation = saveQueue.then(async () => {
        const validInput = validatePrinterConfigurationInput(input);
        if (!validInput) throw new HardwareError("INVALID_CONFIGURATION", "rejected");
        const freshDiscovery = await discovery.discover();
        if (freshDiscovery.status === "unavailable" ||
            !freshDiscovery.devices.some((printer) => printer.identity.id === validInput.printerId)) {
          throw new HardwareError("DEVICE_UNAVAILABLE", "rejected");
        }
        const commit = () => store.save(validInput);
        return commitGuard ? commitGuard(commit) : commit();
      });
      // Serialize fresh validation and persistence in caller invocation order.
      saveQueue = operation.then(() => undefined, () => undefined);
      return operation;
    },
  };
}
