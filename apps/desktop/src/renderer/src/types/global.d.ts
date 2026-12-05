import type {
  SalesIpcError,
  SalesIpcResult,
} from "../../../shared/sales-ipc.js";

import type {
  PrinterDiscoveryResponse,
  PrinterDiscoveryStatus,
} from "../../../main/hardware/printer-discovery.js";

import type { PrinterIpcResult } from "../../../main/hardware/printer-ipc.js";

import type {
  PrinterConfiguration,
  PrinterConfigurationReadResult,
} from "../../../main/hardware/printer-configuration.js";

import type { PrintJobResult } from "../../../../../../packages/hardware-core/src/index";

export {};

declare global {
  // ============================================================
  // AUTHENTICATION AND USER
  // ============================================================

  interface RetailyUser {
    id: string;
    username: string;
    employeeId: string;
    businessId: string;
    fullName: string;
  }

  interface RetailyAuthContext {
    userId: string;
    username: string;
    employeeId: string;
    businessId: string;
    fullName: string;
    roles: string[];
    permissions: string[];
    branchIds: string[];
    business: {
      id: string;
      name: string;
      currency: string;
    };
  }

  // ============================================================
  // BRANCHES
  // ============================================================

  interface RetailyBranch {
    id: string;
    name: string;
    code: string;
    isHeadquarters: boolean;
  }

  interface RetailyBranchListResponse {
    success: true;
    data: RetailyBranch[];
  }

  // ============================================================
  // PRODUCTS AND CATEGORIES
  // ============================================================

  interface RetailyProductStats {
    totalProducts: number;
    activeProducts: number;
    inactiveProducts: number;
    totalCategories: number;
  }

  interface RetailyProduct {
    id: string;
    categoryId: string | null;
    categoryName: string | null;
    name: string;
    sku: string;
    description: string | null;
    unit: string;
    costPriceMinor: number;
    sellingPriceMinor: number;
    trackStock: boolean;
    status: "active" | "inactive";
    barcodes: Array<{
      id: string;
      barcode: string;
      isPrimary: boolean;
    }>;
    createdAt: string;
    updatedAt: string;
  }

  interface RetailyCategory {
    id: string;
    name: string;
    description: string | null;
    parentCategoryId: string | null;
    isActive: number;
    createdAt: string;
    updatedAt: string;
  }

  interface RetailyProductListResponse {
    data: RetailyProduct[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }

  interface RetailyProductInput {
    name: string;
    sku: string;
    categoryId?: string | null;
    description?: string | null;
    unit?: string;
    costPriceMinor: number;
    sellingPriceMinor: number;
    trackStock?: boolean;
    barcode?: string | null;
  }

  interface RetailyProductUpdate {
    name?: string;
    sku?: string;
    categoryId?: string | null;
    description?: string | null;
    unit?: string;
    costPriceMinor?: number;
    sellingPriceMinor?: number;
    trackStock?: boolean;
  }

  interface RetailyProductCategoryInput {
    name: string;
    description?: string | null;
    parentCategoryId?: string | null;
  }

  // ============================================================
  // INVENTORY: ENUMS AND STATUS TYPES
  // ============================================================

  type RetailyStockStatus = "in_stock" | "low_stock" | "out_of_stock";

  type RetailyStockMovementType =
    | "opening"
    | "purchase"
    | "sale"
    | "sale_void"
    | "customer_return"
    | "supplier_return"
    | "adjustment"
    | "transfer_in"
    | "transfer_out";

  type RetailyStockTransferStatus =
    | "draft"
    | "in_transit"
    | "partially_received"
    | "received"
    | "cancelled";

  type RetailyStockAdjustmentReason =
    | "damaged"
    | "expired"
    | "lost"
    | "found"
    | "correction"
    | "other";

  // ============================================================
  // INVENTORY: DASHBOARD AND STATISTICS
  // ============================================================

  interface RetailyInventoryStats {
    totalProducts: number;
    productsInStock: number;
    lowStockProducts: number;
    outOfStockProducts: number;
    totalUnits: number;
  }

  // ============================================================
  // INVENTORY: STOCK RECORDS
  // ============================================================

  interface RetailyInventoryRecord {
    id: string | null;
    branchId: string;
    branchName: string;
    productId: string;
    productName: string;
    sku: string;
    barcode: string | null;
    categoryId: string | null;
    categoryName: string | null;
    unit: string;
    costPriceMinor: number;
    sellingPriceMinor: number;
    quantityOnHand: number;
    reorderLevel: number;
    stockStatus: RetailyStockStatus;
  }

  interface RetailyInventoryListQuery {
    page?: number;
    limit?: number;
    search?: string;
    branchId?: string;
    categoryId?: string;
    stockStatus?: "all" | RetailyStockStatus;
  }

  interface RetailyInventoryListResponse {
    data: RetailyInventoryRecord[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }

  interface RetailyProductBranchStock {
    id: string | null;
    branchId: string;
    branchName: string;
    quantityOnHand: number;
    reorderLevel: number;
    stockStatus: RetailyStockStatus;
  }

  interface RetailyProductInventory {
    productId: string;
    productName: string;
    sku: string;
    branches: RetailyProductBranchStock[];
  }

  // ============================================================
  // INVENTORY: STOCK OPERATIONS
  // ============================================================

  interface RetailyReceiveStockInput {
    branchId: string;
    productId: string;
    quantity: number;
    unitCostMinor?: number;
    notes?: string;
    reference?: string;
  }

  interface RetailyAdjustStockInput {
    branchId: string;
    productId: string;
    quantityDelta: number;
    reason: RetailyStockAdjustmentReason;
    notes: string;
  }

  interface RetailyReorderLevelInput {
    branchId: string;
    reorderLevel: number;
  }

  interface RetailyReceiveStockResult {
    movementId: string;
    branchId: string;
    productId: string;
    quantityReceived: number;
    quantityBefore: number;
    quantityAfter: number;
  }

  interface RetailyAdjustStockResult {
    movementId: string;
    branchId: string;
    productId: string;
    quantityDelta: number;
    quantityBefore: number;
    quantityAfter: number;
    reason: string;
  }

  interface RetailyReorderLevelResult {
    branchId: string;
    productId: string;
    reorderLevel: number;
  }

  // ============================================================
  // INVENTORY: STOCK MOVEMENT HISTORY
  // ============================================================

  interface RetailyStockMovement {
    id: string;
    branchId: string;
    branchName: string;
    productId: string;
    productName: string;
    movementType: RetailyStockMovementType;
    quantityDelta: number;
    quantityBefore: number;
    quantityAfter: number;
    referenceType: string | null;
    referenceId: string | null;
    notes: string | null;
    createdByEmployeeId: string | null;
    createdAt: string;
  }

  interface RetailyStockMovementQuery {
    page?: number;
    limit?: number;
    branchId?: string;
    productId?: string;
    movementType?: RetailyStockMovementType;
    startDate?: string;
    endDate?: string;
  }

  interface RetailyStockMovementListResponse {
    data: RetailyStockMovement[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }

  // ============================================================
  // INVENTORY: STOCK TRANSFERS
  // ============================================================

  interface RetailyCreateStockTransferInput {
    sourceBranchId: string;
    destinationBranchId: string;
    notes?: string;
    items: Array<{
      productId: string;
      quantity: number;
    }>;
  }

  interface RetailyCreateStockTransferResult {
    id: string;
    transferNumber: string;
    status: "draft";
    sourceBranchId: string;
    destinationBranchId: string;
    itemCount: number;
  }

  interface RetailyStockTransferItem {
    id: string;
    product_id: string;
    product_name: string;
    sku: string;
    unit: string;
    quantity_requested: number;
    quantity_received: number;
    created_at: string;
    updated_at: string;
  }

  interface RetailyStockTransfer {
    id: string;
    transferNumber: string;
    sourceBranchId: string;
    sourceBranchName: string;
    destinationBranchId: string;
    destinationBranchName: string;
    status: RetailyStockTransferStatus;
    notes: string | null;
    createdAt: string;
    updatedAt: string;
    dispatchedAt: string | null;
    receivedAt: string | null;
    items: RetailyStockTransferItem[];
  }

  interface RetailyStockTransferListItem {
    id: string;
    transfer_number: string;
    status: RetailyStockTransferStatus;
    notes: string | null;
    created_at: string;
    dispatched_at: string | null;
    received_at: string | null;
    source_branch_name: string;
    destination_branch_name: string;
    item_count: number;
  }

  interface RetailyStockTransferQuery {
    page?: number;
    limit?: number;
    branchId?: string;
    status?: RetailyStockTransferStatus;
  }

  interface RetailyStockTransferListResponse {
    data: RetailyStockTransferListItem[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }

  interface RetailyTransferDispatchResult {
    transferId: string;
    status: "in_transit";
    dispatchedItems: number;
  }

  interface RetailyReceiveStockTransferInput {
    items: Array<{
      itemId: string;
      quantityReceived: number;
    }>;
    notes?: string;
  }

  interface RetailyTransferReceiptResult {
    transferId: string;
    status: "partially_received" | "received";
    receivedQuantity: number;
    items: unknown[];
  }

  interface RetailyTransferCancellationResult {
    transferId: string;
    status: "cancelled";
  }

  // ============================================================
  // SALES: PAYMENT AND DISCOUNT TYPES
  // ============================================================

  type RetailyPaymentMethod =
    | "cash"
    | "card"
    | "ecocash"
    | "innbucks"
    | "bank_transfer"
    | "other";

  type RetailyDiscount =
    | { type: "none" }
    | { type: "fixed"; value: number }
    | { type: "percentage"; value: number };

  // ============================================================
  // SALES: CREATE SALE
  // ============================================================

  interface RetailyCreateSaleRequest {
    branchId: string;
    customerId?: string | null;
    items: Array<{
      productId: string;
      quantity: number;
      discount?: RetailyDiscount;
    }>;
    discount?: RetailyDiscount;
    payments: Array<{
      method: RetailyPaymentMethod;
      amountMinor: number;
      reference?: string;
      notes?: string;
    }>;
    notes?: string;
  }

  // ============================================================
  // SALES: SALE RESPONSE
  // ============================================================

  interface RetailySaleItemResponse {
    id: string;
    productId: string;
    productName: string;
    productSku: string;
    productUnit: string;
    quantity: number;
    unitCostMinor: number;
    unitPriceMinor: number;
    lineSubtotalMinor: number;
    discountType: "none" | "fixed" | "percentage";
    discountValue: number;
    discountAmountMinor: number;
    lineTotalMinor: number;
  }

  interface RetailySalePaymentResponse {
    id: string;
    paymentMethod: RetailyPaymentMethod;
    amountMinor: number;
    reference: string | null;
    notes: string | null;
    createdAt: string;
  }

  interface RetailySaleResponse {
    id: string;
    businessId: string;
    branchId: string;
    employeeId: string;
    customerId: string | null;
    saleNumber: string;
    receiptNumber: string;
    status: "completed" | "voided";
    currency: string;
    subtotalMinor: number;
    discountType: "none" | "fixed" | "percentage";
    discountValue: number;
    discountAmountMinor: number;
    totalMinor: number;
    amountPaidMinor: number;
    changeMinor: number;
    notes: string | null;
    completedAt: string;
    createdAt: string;
    items: RetailySaleItemResponse[];
    payments: RetailySalePaymentResponse[];
  }

  interface RetailyCreateSaleResponse {
    message: string;
    data: RetailySaleResponse;
  }

  interface RetailyIndividualSaleResponse {
    data: RetailySaleResponse;
  }

  // ============================================================
  // SALES: CHECKOUT ATTEMPTS
  // ============================================================

  interface RetailyCheckoutAttempt {
    idempotencyKey: string;
    status: "pending" | "completed";
    request: RetailyCreateSaleRequest;
    saleId: string | null;
    createdAt: string;
    updatedAt: string;
    completedAt: string | null;
    sale: RetailySaleResponse | null;
  }

  interface RetailyCheckoutAttemptResponse {
    data: RetailyCheckoutAttempt;
  }

  interface RetailyCheckoutAttemptListResponse {
    data: RetailyCheckoutAttempt[];
  }

  // ============================================================
  // SALES: LISTING AND SEARCH
  // ============================================================

  type RetailySalesIpcError = SalesIpcError;
  type RetailySalesIpcResult<T> = SalesIpcResult<T>;

  interface RetailySalesListQuery {
    branchId?: string;
    customerId?: string;
    employeeId?: string;
    status?: "completed" | "voided";
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }

  interface RetailySalesListItemResponse {
    id: string;
    saleNumber: string;
    receiptNumber: string;
    status: "completed" | "voided";
    branchId: string;
    branchName: string;
    employeeId: string;
    employeeName: string;
    customerId: string | null;
    customerName: string | null;
    currency: string;
    subtotalMinor: number;
    discountAmountMinor: number;
    totalMinor: number;
    amountPaidMinor: number;
    changeMinor: number;
    completedAt: string;
  }

  interface RetailySalesListResponse {
    data: RetailySalesListItemResponse[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }

  // ============================================================
  // API: GENERIC REQUEST CONTRACT
  // ============================================================

  interface RetailyHttpRequest {
    method: "GET" | "POST" | "PATCH";
    endpoint: string;
    body?: unknown;
  }

  // ============================================================
  // MAIN RETAILY API
  // ============================================================

  interface RetailyAPI {
    // ----------------------------------------------------------
    // APPLICATION AND SERVER
    // ----------------------------------------------------------

    getVersion(): Promise<string>;

    getServerHealth(): Promise<{
      status: string;
      message?: string;
      application?: string;
      service?: string;
      database?: string;
      schemaVersion?: number;
      onboardingRequired?: boolean;
      timestamp?: string;
    }>;

    // ----------------------------------------------------------
    // AUTHENTICATION
    // ----------------------------------------------------------

    login(credentials: { username: string; password: string }): Promise<{
      success: boolean;
      expiresAt: string;
      user: RetailyUser;
    }>;

    getCurrentUser(): Promise<RetailyAuthContext>;

    getOnboardingStatus(): Promise<{
      required: boolean;
    }>;

    logout(): Promise<{
      success: boolean;
    }>;

    createOwner(details: {
      businessName: string;
      ownerName: string;
      username: string;
      password: string;
      email?: string;
      phone?: string;
      branchName: string;
      branchCode: string;
      registerName: string;
      registerCode: string;
      currency: string;
    }): Promise<{
      success: boolean;
      businessId: string;
      branchId: string;
      registerId: string;
      ownerId: string;
    }>;

    // ----------------------------------------------------------
    // BRANCHES
    // ----------------------------------------------------------

    branches: {
      list(): Promise<RetailyBranchListResponse>;
    };

    // ----------------------------------------------------------
    // PRODUCTS
    // ----------------------------------------------------------

    products: {
      request<T>(request: RetailyHttpRequest): Promise<T>;
    };

    // ----------------------------------------------------------
    // INVENTORY
    // ----------------------------------------------------------

    inventory: {
      request<T>(request: RetailyHttpRequest): Promise<T>;
    };

    // ----------------------------------------------------------
    // SALES
    // ----------------------------------------------------------

    sales: {
      createSale(
        input: RetailyCreateSaleRequest,
        idempotencyKey: string,
      ): Promise<RetailySalesIpcResult<RetailyCreateSaleResponse>>;

      listSales(
        query?: RetailySalesListQuery,
      ): Promise<RetailySalesIpcResult<RetailySalesListResponse>>;

      getSale(
        id: string,
      ): Promise<RetailySalesIpcResult<RetailyIndividualSaleResponse>>;

      saveCheckoutAttempt(
        input: RetailyCreateSaleRequest,
        idempotencyKey: string,
      ): Promise<RetailySalesIpcResult<RetailyCheckoutAttemptResponse>>;

      listPendingCheckoutAttempts(): Promise<
        RetailySalesIpcResult<RetailyCheckoutAttemptListResponse>
      >;

      getCheckoutAttempt(
        idempotencyKey: string,
      ): Promise<RetailySalesIpcResult<RetailyCheckoutAttemptResponse>>;
    };

    // ----------------------------------------------------------
    // HARDWARE
    // ----------------------------------------------------------

    hardware: {
      printers: {
        discover(): Promise<PrinterIpcResult<PrinterDiscoveryResponse>>;

        getDiscoveryStatus(): Promise<PrinterIpcResult<PrinterDiscoveryStatus>>;

        readConfiguration(): Promise<
          PrinterIpcResult<PrinterConfigurationReadResult>
        >;

        saveConfiguration(configuration: {
          printerId: string;
          paperWidth: "58mm" | "80mm";
        }): Promise<PrinterIpcResult<PrinterConfiguration>>;

        testPrint(): Promise<PrinterIpcResult<PrintJobResult>>;
      };
    };
  }

  // ============================================================
  // WINDOW GLOBAL
  // ============================================================

  interface Window {
    retaily: RetailyAPI;
  }
}
