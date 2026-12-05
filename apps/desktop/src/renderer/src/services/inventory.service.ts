
const inventoryAPI = window.retaily.inventory;

// ============================================================
// QUERY TYPES
// ============================================================

export interface InventoryListParams extends RetailyInventoryListQuery {}

export interface StockMovementListParams
  extends RetailyStockMovementQuery {}

export interface StockTransferListParams
  extends RetailyStockTransferQuery {}

// ============================================================
// QUERY BUILDER
// ============================================================

function buildQuery(
  params: Record<string, string | number | undefined>,
) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      query.set(key, String(value));
    }
  }

  return query.toString();
}

function withQuery(
  endpoint: string,
  params: Record<string, string | number | undefined>,
) {
  const query = buildQuery(params);
  return query ? `${endpoint}?${query}` : endpoint;
}

// ============================================================
// INVENTORY SERVICE
// ============================================================

export const inventoryService = {
  // ----------------------------------------------------------
  // DASHBOARD STATISTICS
  // ----------------------------------------------------------

  async stats(branchId?: string) {
    return inventoryAPI.request<{
      data: RetailyInventoryStats;
    }>({
      method: "GET",
      endpoint: withQuery("/api/inventory/stats", {
        branchId,
      }),
    });
  },

  // ----------------------------------------------------------
  // INVENTORY LIST
  // ----------------------------------------------------------

  async list(params: InventoryListParams = {}) {
    return inventoryAPI.request<RetailyInventoryListResponse>({
      method: "GET",
      endpoint: withQuery("/api/inventory", {
        page: params.page,
        limit: params.limit,
        search: params.search,
        branchId: params.branchId,
        categoryId: params.categoryId,
        stockStatus: params.stockStatus,
      }),
    });
  },

  // ----------------------------------------------------------
  // PRODUCT INVENTORY ACROSS BRANCHES
  // ----------------------------------------------------------

  async getProductInventory(productId: string) {
    return inventoryAPI.request<{
      data: RetailyProductInventory;
    }>({
      method: "GET",
      endpoint: `/api/inventory/${encodeURIComponent(productId)}`,
    });
  },

  // ----------------------------------------------------------
  // RECEIVE STOCK
  // ----------------------------------------------------------

  async receiveStock(input: RetailyReceiveStockInput) {
    return inventoryAPI.request<{
      message: string;
      data: RetailyReceiveStockResult;
    }>({
      method: "POST",
      endpoint: "/api/inventory/receive",
      body: input,
    });
  },

  // ----------------------------------------------------------
  // STOCK ADJUSTMENTS
  // ----------------------------------------------------------

  async adjustStock(input: RetailyAdjustStockInput) {
    return inventoryAPI.request<{
      message: string;
      data: RetailyAdjustStockResult;
    }>({
      method: "POST",
      endpoint: "/api/inventory/adjustments",
      body: input,
    });
  },

  // ----------------------------------------------------------
  // REORDER LEVEL
  // ----------------------------------------------------------

  async updateReorderLevel(
    productId: string,
    input: RetailyReorderLevelInput,
  ) {
    return inventoryAPI.request<{
      message: string;
      data: unknown;
    }>({
      method: "PATCH",
      endpoint: `/api/inventory/${encodeURIComponent(productId)}/reorder-level`,
      body: input,
    });
  },

  // ----------------------------------------------------------
  // STOCK MOVEMENT HISTORY
  // ----------------------------------------------------------

  async movements(params: StockMovementListParams = {}) {
    return inventoryAPI.request<RetailyStockMovementListResponse>({
      method: "GET",
      endpoint: withQuery("/api/inventory/movements", {
        page: params.page,
        limit: params.limit,
        branchId: params.branchId,
        productId: params.productId,
        movementType: params.movementType,
        startDate: params.startDate,
        endDate: params.endDate,
      }),
    });
  },

  // ----------------------------------------------------------
  // STOCK TRANSFER LIST
  // ----------------------------------------------------------

  async transfers(params: StockTransferListParams = {}) {
    return inventoryAPI.request<RetailyStockTransferListResponse>({
      method: "GET",
      endpoint: withQuery("/api/inventory/transfers", {
        page: params.page,
        limit: params.limit,
        branchId: params.branchId,
        status: params.status,
      }),
    });
  },

  // ----------------------------------------------------------
  // CREATE STOCK TRANSFER
  // ----------------------------------------------------------

  async createTransfer(input: RetailyCreateStockTransferInput) {
    return inventoryAPI.request<{
      message: string;
      data: RetailyCreateStockTransferResult;
    }>({
      method: "POST",
      endpoint: "/api/inventory/transfers",
      body: input,
    });
  },

  // ----------------------------------------------------------
  // GET TRANSFER DETAILS
  // ----------------------------------------------------------

  async getTransfer(transferId: string) {
    return inventoryAPI.request<{
      data: RetailyStockTransfer;
    }>({
      method: "GET",
      endpoint: `/api/inventory/transfers/${encodeURIComponent(transferId)}`,
    });
  },

  // ----------------------------------------------------------
  // DISPATCH TRANSFER
  // ----------------------------------------------------------

  async dispatchTransfer(transferId: string) {
    return inventoryAPI.request<{
      message: string;
      data: RetailyTransferDispatchResult;
    }>({
      method: "POST",
      endpoint: `/api/inventory/transfers/${encodeURIComponent(transferId)}/dispatch`,
    });
  },

  // ----------------------------------------------------------
  // RECEIVE TRANSFER
  // ----------------------------------------------------------

  async receiveTransfer(
    transferId: string,
    input: RetailyReceiveStockTransferInput,
  ) {
    return inventoryAPI.request<{
      message: string;
      data: RetailyTransferReceiptResult;
    }>({
      method: "POST",
      endpoint: `/api/inventory/transfers/${encodeURIComponent(transferId)}/receive`,
      body: input,
    });
  },

  // ----------------------------------------------------------
  // CANCEL TRANSFER
  // ----------------------------------------------------------

  async cancelTransfer(
    transferId: string,
    notes: string,
  ) {
    return inventoryAPI.request<{
      message: string;
      data: RetailyTransferCancellationResult;
    }>({
      method: "POST",
      endpoint: `/api/inventory/transfers/${encodeURIComponent(transferId)}/cancel`,
      body: { notes },
    });
  },
};
