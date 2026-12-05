import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Boxes,
  ChevronLeft,
  ChevronRight,
  CircleOff,
  Package,
  RefreshCw,
  Search,
  Warehouse,
  X,
  PlusCircle,
} from "lucide-react";

import { inventoryService } from "../../../services/inventory.service";
import { branchesService } from "../../../services/branches.service";
import styles from "./inventory-page.module.scss";
import ReceiveStockModal from "./components/receive-stock-modal";
import AdjustStockModal from "./components/adjust-stock-modal";

interface InventoryPageProps {
  permissions: string[];
}

type StockFilter = "all" | RetailyStockStatus;

const initialStats: RetailyInventoryStats = {
  totalProducts: 0,
  productsInStock: 0,
  lowStockProducts: 0,
  outOfStockProducts: 0,
  totalUnits: 0,
};

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

function formatQuantity(quantity: number, unit: string) {
  return `${new Intl.NumberFormat().format(quantity)} ${unit || "units"}`;
}

export default function InventoryPage({ permissions }: InventoryPageProps) {
  const canManage = permissions.includes("inventory.manage");
  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);

  const [branches, setBranches] = useState<RetailyBranch[]>([]);
  const [selectedBranch, setSelectedBranch] = useState("");

  const [stats, setStats] = useState<RetailyInventoryStats>(initialStats);
  const [inventory, setInventory] = useState<RetailyInventoryRecord[]>([]);

  const [search, setSearch] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");

  const [pagination, setPagination] = useState({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 0,
  });

  const [loading, setLoading] = useState(true);
  const [statsLoading, setStatsLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [branchError, setBranchError] = useState("");

  const loadBranches = useCallback(async () => {
    try {
      const response = await branchesService.list();
      setBranches(response.data);
    } catch (error) {
      setBranchError(getErrorMessage(error));
    }
  }, []);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);

    try {
      const response = await inventoryService.stats(
        selectedBranch || undefined,
      );
      setStats(response.data);
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setStatsLoading(false);
    }
  }, [selectedBranch]);

  const loadInventory = useCallback(
    async (page = 1) => {
      setLoading(true);
      setPageError("");

      try {
        const response = await inventoryService.list({
          page,
          limit: pagination.limit,
          search: submittedSearch.trim() || undefined,
          branchId: selectedBranch || undefined,
          stockStatus: stockFilter,
        });

        setInventory(response.data);
        setPagination(response.pagination);
      } catch (error) {
        setPageError(getErrorMessage(error));
      } finally {
        setLoading(false);
      }
    },
    [pagination.limit, selectedBranch, stockFilter, submittedSearch],
  );

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    void loadInventory(1);
  }, [loadInventory]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmittedSearch(search);
  }

  function clearSearch() {
    setSearch("");
    setSubmittedSearch("");
  }

  async function refresh() {
    await Promise.all([
      loadStats(),
      loadInventory(pagination.page),
      loadBranches(),
    ]);
  }

  const pageStart =
    pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;

  const pageEnd = Math.min(
    pagination.page * pagination.limit,
    pagination.total,
  );

  return (
    <div className={styles.page}>
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>STOCK MANAGEMENT</span>
          <h1>Inventory</h1>
          <p>
            Monitor stock levels, identify shortages and keep your products
            moving.
          </p>
        </div>

        <div className={styles.headingActions}>
          {canManage && (
            <>
              <button
                type="button"
                className={styles.adjustButton}
                onClick={() => setAdjustModalOpen(true)}
              >
                <Package size={17} />
                Adjust stock
              </button>

              <button
                type="button"
                className={styles.receiveButton}
                onClick={() => setReceiveModalOpen(true)}
              >
                <PlusCircle size={17} />
                Receive stock
              </button>
            </>
          )}

          <button
            type="button"
            className={styles.refreshButton}
            onClick={() => void refresh()}
            disabled={loading || statsLoading}
            title="Refresh inventory"
          >
            <RefreshCw
              size={17}
              className={loading || statsLoading ? styles.spinning : ""}
            />
          </button>
        </div>
      </div>

      {branchError && (
        <div className={styles.errorMessage}>
          <AlertCircle size={17} />
          <span>{branchError}</span>
        </div>
      )}

      <section className={styles.statsGrid}>
        <article className={styles.statCard}>
          <div className={styles.statIcon}>
            <Package size={19} />
          </div>
          <div>
            <span>Tracked product records</span>
            <strong>
              {statsLoading ? "..." : stats.totalProducts.toLocaleString()}
            </strong>
          </div>
        </article>

        <article className={styles.statCard}>
          <div className={`${styles.statIcon} ${styles.greenIcon}`}>
            <Boxes size={19} />
          </div>
          <div>
            <span>Products in stock</span>
            <strong>
              {statsLoading ? "..." : stats.productsInStock.toLocaleString()}
            </strong>
          </div>
        </article>

        <article className={styles.statCard}>
          <div className={`${styles.statIcon} ${styles.orangeIcon}`}>
            <AlertTriangle size={19} />
          </div>
          <div>
            <span>Low stock</span>
            <strong>
              {statsLoading ? "..." : stats.lowStockProducts.toLocaleString()}
            </strong>
          </div>
        </article>

        <article className={styles.statCard}>
          <div className={`${styles.statIcon} ${styles.redIcon}`}>
            <CircleOff size={19} />
          </div>
          <div>
            <span>Out of stock</span>
            <strong>
              {statsLoading ? "..." : stats.outOfStockProducts.toLocaleString()}
            </strong>
          </div>
        </article>
      </section>

      <section className={styles.inventoryPanel}>
        <div className={styles.panelHeading}>
          <div>
            <h2>Stock overview</h2>
            <p>
              View stock quantities and reorder levels across your branches.
            </p>
          </div>

          <div className={styles.branchSelector}>
            <Warehouse size={17} />
            <select
              value={selectedBranch}
              onChange={(event) => setSelectedBranch(event.target.value)}
              aria-label="Select branch"
            >
              <option value="">All accessible branches</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.filters}>
          <form className={styles.searchBox} onSubmit={handleSearch}>
            <Search size={18} />

            <input
              type="search"
              placeholder="Search product name, SKU or barcode..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />

            {search && (
              <button
                type="button"
                onClick={clearSearch}
                aria-label="Clear search"
              >
                <X size={15} />
              </button>
            )}
          </form>

          <select
            className={styles.filterSelect}
            value={stockFilter}
            onChange={(event) =>
              setStockFilter(event.target.value as StockFilter)
            }
            aria-label="Filter stock status"
          >
            <option value="all">All stock statuses</option>
            <option value="in_stock">In stock</option>
            <option value="low_stock">Low stock</option>
            <option value="out_of_stock">Out of stock</option>
          </select>
        </div>

        {pageError && (
          <div className={styles.errorMessage}>
            <AlertCircle size={17} />
            <span>{pageError}</span>
            <button
              type="button"
              onClick={() => setPageError("")}
              aria-label="Dismiss error"
            >
              <X size={15} />
            </button>
          </div>
        )}

        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>PRODUCT</th>
                <th>SKU</th>
                <th>BRANCH</th>
                <th>QUANTITY ON HAND</th>
                <th>REORDER LEVEL</th>
                <th>STOCK STATUS</th>
              </tr>
            </thead>

            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className={styles.loadingCell}>
                    <RefreshCw size={20} className={styles.spinning} />
                    Loading inventory...
                  </td>
                </tr>
              ) : inventory.length === 0 ? (
                <tr>
                  <td colSpan={6} className={styles.emptyCell}>
                    <div className={styles.emptyIcon}>
                      <Package size={25} />
                    </div>
                    <strong>No inventory records found</strong>
                    <span>
                      {submittedSearch || stockFilter !== "all"
                        ? "Try changing your search or filters."
                        : "Products with stock tracking enabled will appear here."}
                    </span>
                  </td>
                </tr>
              ) : (
                inventory.map((item, index) => (
                  <tr key={`${item.branchId}-${item.productId}-${index}`}>
                    <td>
                      <div className={styles.productName}>
                        <div className={styles.productIcon}>
                          <Package size={17} />
                        </div>
                        <div>
                          <strong>{item.productName}</strong>
                          <span>{item.categoryName || "Uncategorised"}</span>
                        </div>
                      </div>
                    </td>

                    <td className={styles.skuCell}>{item.sku}</td>

                    <td>
                      <span className={styles.branchName}>
                        {item.branchName}
                      </span>
                    </td>

                    <td className={styles.quantityCell}>
                      <strong>
                        {formatQuantity(item.quantityOnHand, item.unit)}
                      </strong>
                    </td>

                    <td className={styles.reorderCell}>
                      {formatQuantity(item.reorderLevel, item.unit)}
                    </td>

                    <td>
                      <StockStatusBadge status={item.stockStatus} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className={styles.pagination}>
          <span>
            Showing <strong>{pageStart}</strong> to <strong>{pageEnd}</strong>{" "}
            of <strong>{pagination.total}</strong> records
          </span>

          <div className={styles.paginationActions}>
            <button
              type="button"
              disabled={loading || pagination.page <= 1}
              onClick={() => void loadInventory(pagination.page - 1)}
            >
              <ChevronLeft size={17} />
              Previous
            </button>

            <span>
              Page {pagination.page} of {Math.max(pagination.totalPages, 1)}
            </span>

            <button
              type="button"
              disabled={
                loading ||
                pagination.totalPages === 0 ||
                pagination.page >= pagination.totalPages
              }
              onClick={() => void loadInventory(pagination.page + 1)}
            >
              Next
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </section>

      {receiveModalOpen && (
        <ReceiveStockModal
          branches={branches}
          defaultBranchId={selectedBranch}
          onClose={() => setReceiveModalOpen(false)}
          onSuccess={() => {
            void refresh();
          }}
        />
      )}

      {adjustModalOpen && (
        <AdjustStockModal
          branches={branches}
          defaultBranchId={selectedBranch}
          onClose={() => setAdjustModalOpen(false)}
          onSuccess={() => {
            void refresh();
          }}
        />
      )}

      {!canManage && (
        <p className={styles.permissionNote}>
          You have read-only inventory access. Contact your administrator for
          stock management permissions.
        </p>
      )}
    </div>
  );
}

function StockStatusBadge({ status }: { status: RetailyStockStatus }) {
  const labels: Record<RetailyStockStatus, string> = {
    in_stock: "In stock",
    low_stock: "Low stock",
    out_of_stock: "Out of stock",
  };

  const classNames: Record<RetailyStockStatus, string> = {
    in_stock: styles.inStockBadge,
    low_stock: styles.lowStockBadge,
    out_of_stock: styles.outOfStockBadge,
  };

  return (
    <span className={classNames[status]}>
      <span />
      {labels[status]}
    </span>
  );
}
