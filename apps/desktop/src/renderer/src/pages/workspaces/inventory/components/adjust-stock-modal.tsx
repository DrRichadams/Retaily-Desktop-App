import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  LoaderCircle,
  Package,
  X,
} from "lucide-react";

import { inventoryService } from "../../../../services/inventory.service";
import { productsService } from "../../../../services/products.service";
import styles from "./adjust-stock-modal.module.scss";

interface AdjustStockModalProps {
  branches: RetailyBranch[];
  defaultBranchId?: string;
  onClose: () => void;
  onSuccess: () => void;
}

type ModalStep = "details" | "review" | "success";
type AdjustmentDirection = "increase" | "decrease";

interface AdjustmentResult {
  movementId: string;
  branchId: string;
  productId: string;
  quantityDelta: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string;
}

const reasonOptions: Array<{
  value: RetailyStockAdjustmentReason;
  label: string;
  description: string;
}> = [
  {
    value: "damaged",
    label: "Damaged goods",
    description: "Items damaged during storage or handling",
  },
  {
    value: "expired",
    label: "Expired goods",
    description: "Items that have passed their expiry date",
  },
  {
    value: "lost",
    label: "Lost or missing",
    description: "Stock that cannot be physically accounted for",
  },
  {
    value: "found",
    label: "Found stock",
    description: "Stock discovered but not recorded in the system",
  },
  {
    value: "correction",
    label: "Stock count correction",
    description: "Correction following a physical stock count",
  },
  {
    value: "other",
    label: "Other",
    description: "Another reason requiring an explanation",
  },
];

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

function formatQuantity(quantity: number, unit: string) {
  return `${new Intl.NumberFormat().format(quantity)} ${unit || "units"}`;
}

export default function AdjustStockModal({
  branches,
  defaultBranchId = "",
  onClose,
  onSuccess,
}: AdjustStockModalProps) {
  const [step, setStep] = useState<ModalStep>("details");

  const [products, setProducts] = useState<RetailyProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState("");
  const [productSearch, setProductSearch] = useState("");

  const [branchId, setBranchId] = useState(defaultBranchId);
  const [productId, setProductId] = useState("");

  const [quantity, setQuantity] = useState("");
  const [direction, setDirection] = useState<AdjustmentDirection>("decrease");

  const [reason, setReason] =
    useState<RetailyStockAdjustmentReason>("correction");
  const [notes, setNotes] = useState("");

  const [quantityBefore, setQuantityBefore] = useState<number | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceError, setBalanceError] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AdjustmentResult | null>(null);

  const loadProducts = useCallback(async () => {
    setProductsLoading(true);
    setProductsError("");

    try {
      const response = await productsService.list({
        page: 1,
        limit: 100,
        search: productSearch.trim() || undefined,
        status: "active",
      });

      setProducts(
        response.data.filter(
          (product) => product.status === "active" && product.trackStock,
        ),
      );
    } catch (loadError) {
      setProductsError(getErrorMessage(loadError));
    } finally {
      setProductsLoading(false);
    }
  }, [productSearch]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const selectedProduct = products.find((product) => product.id === productId);

  const selectedBranch = branches.find((branch) => branch.id === branchId);

  // Load the selected product's balance at the selected branch.
  useEffect(() => {
    let active = true;

    setQuantityBefore(null);
    setBalanceError("");

    if (!productId || !branchId) {
      setBalanceLoading(false);
      return () => {
        active = false;
      };
    }

    async function loadBalance() {
      setBalanceLoading(true);

      try {
        const response = await inventoryService.getProductInventory(productId);

        if (!active) return;

        const branchRecord = response.data.branches.find(
          (record) => record.branchId === branchId,
        );

        if (!branchRecord) {
          setBalanceError(
            "The selected product has no inventory record for this branch.",
          );
          return;
        }

        setQuantityBefore(branchRecord.quantityOnHand);
      } catch (loadError) {
        if (active) {
          setBalanceError(getErrorMessage(loadError));
        }
      } finally {
        if (active) setBalanceLoading(false);
      }
    }

    void loadBalance();

    return () => {
      active = false;
    };
  }, [productId, branchId]);

  const parsedQuantity = Number(quantity);
  const quantityDelta =
    direction === "increase" ? parsedQuantity : -parsedQuantity;

  const quantityAfter =
    quantityBefore === null ? null : quantityBefore + quantityDelta;

  function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (!branchId || !selectedBranch) {
      setError("Please select a branch.");
      return;
    }

    if (!productId || !selectedProduct) {
      setError("Please select a stock-tracked product.");
      return;
    }

    if (
      !Number.isFinite(parsedQuantity) ||
      parsedQuantity <= 0 ||
      parsedQuantity > 1_000_000_000
    ) {
      setError("Enter a valid adjustment quantity greater than zero.");
      return;
    }

    if (quantityBefore === null) {
      setError("The current branch stock quantity could not be verified.");
      return;
    }

    if (balanceLoading || balanceError) {
      setError("Please wait until the current stock quantity is available.");
      return;
    }

    if (quantityAfter === null || quantityAfter < -0.0000001) {
      setError("This adjustment would result in negative stock.");
      return;
    }

    if (!notes.trim()) {
      setError("Please explain why this adjustment is required.");
      return;
    }

    if (notes.trim().length > 500) {
      setError("Notes must be 500 characters or fewer.");
      return;
    }

    setStep("review");
  }

  async function handleConfirm() {
    if (
      !selectedProduct ||
      !selectedBranch ||
      quantityBefore === null ||
      submitting
    ) {
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      const response = await inventoryService.adjustStock({
        branchId,
        productId,
        quantityDelta,
        reason,
        notes: notes.trim(),
      });

      setResult(response.data);
      setStep("success");
      onSuccess();
    } catch (submitError) {
      setError(getErrorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  function handleClose() {
    if (!submitting) onClose();
  }

  return (
    <div className={styles.overlay}>
      <section
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="adjust-stock-title"
      >
        <header className={styles.header}>
          <div className={styles.headerIcon}>
            <Package size={21} />
          </div>

          <div className={styles.headerText}>
            <h2 id="adjust-stock-title">
              {step === "success" ? "Adjustment recorded" : "Adjust stock"}
            </h2>
            <p>
              {step === "details" && "Correct the stock balance for a branch."}
              {step === "review" && "Review the adjustment before confirming."}
              {step === "success" &&
                "The stock adjustment was recorded successfully."}
            </p>
          </div>

          <button
            type="button"
            className={styles.closeButton}
            onClick={handleClose}
            disabled={submitting}
            aria-label="Close"
          >
            <X size={19} />
          </button>
        </header>

        <div className={styles.stepIndicator}>
          <span
            className={
              step === "details" ? styles.activeStep : styles.completeStep
            }
          >
            <span>1</span>
            Details
          </span>

          <div />

          <span
            className={
              step === "review"
                ? styles.activeStep
                : step === "success"
                  ? styles.completeStep
                  : ""
            }
          >
            <span>2</span>
            Review
          </span>
        </div>

        {error && (
          <div className={styles.errorMessage} role="alert">
            <AlertCircle size={17} />
            <span>{error}</span>
          </div>
        )}

        {step === "details" && (
          <form className={styles.form} onSubmit={handleReview}>
            <label className={styles.field}>
              <span>Branch *</span>
              <select
                value={branchId}
                onChange={(event) => setBranchId(event.target.value)}
                required
              >
                <option value="">Select a branch</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </label>

            <div className={styles.field}>
              <label htmlFor="adjust-product-search">Product *</label>

              <input
                id="adjust-product-search"
                type="search"
                placeholder="Search products..."
                value={productSearch}
                onChange={(event) => {
                  setProductSearch(event.target.value);
                  setProductId("");
                }}
              />

              <select
                value={productId}
                onChange={(event) => setProductId(event.target.value)}
                disabled={productsLoading || products.length === 0}
                required
              >
                <option value="">
                  {productsLoading
                    ? "Loading products..."
                    : products.length === 0
                      ? "No matching stock-tracked products"
                      : "Select a product"}
                </option>

                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name} ({product.sku})
                  </option>
                ))}
              </select>

              {productsError && (
                <span className={styles.fieldError}>
                  {productsError}{" "}
                  <button type="button" onClick={() => void loadProducts()}>
                    Retry
                  </button>
                </span>
              )}

              {!productsLoading &&
                !productsError &&
                products.length === 100 && (
                  <small>
                    Showing up to 100 matching products. Refine your search if
                    needed.
                  </small>
                )}
            </div>

            {selectedProduct && (
              <div className={styles.currentBalance}>
                <span>
                  Current quantity at {selectedBranch?.name || "branch"}
                </span>

                {balanceLoading ? (
                  <strong>
                    <LoaderCircle size={15} className={styles.spinning} />
                    Loading balance...
                  </strong>
                ) : balanceError ? (
                  <span className={styles.balanceError}>{balanceError}</span>
                ) : quantityBefore !== null ? (
                  <strong>
                    {formatQuantity(quantityBefore, selectedProduct.unit)}
                  </strong>
                ) : (
                  <span>Select a branch to load the balance.</span>
                )}
              </div>
            )}

            <div className={styles.field}>
              <span>Adjustment direction *</span>

              <div className={styles.directionChoices}>
                <button
                  type="button"
                  className={
                    direction === "increase"
                      ? styles.increaseSelected
                      : styles.directionButton
                  }
                  onClick={() => setDirection("increase")}
                >
                  <ArrowUp size={17} />
                  Increase
                </button>

                <button
                  type="button"
                  className={
                    direction === "decrease"
                      ? styles.decreaseSelected
                      : styles.directionButton
                  }
                  onClick={() => setDirection("decrease")}
                >
                  <ArrowDown size={17} />
                  Decrease
                </button>
              </div>
            </div>

            <label className={styles.field}>
              <span>Adjustment quantity *</span>
              <input
                type="number"
                min="0.000001"
                max="1000000000"
                step="any"
                inputMode="decimal"
                placeholder="Enter quantity"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                required
              />
              {selectedProduct && (
                <small>Unit: {selectedProduct.unit || "units"}</small>
              )}
            </label>

            <label className={styles.field}>
              <span>Reason *</span>
              <select
                value={reason}
                onChange={(event) =>
                  setReason(event.target.value as RetailyStockAdjustmentReason)
                }
                required
              >
                {reasonOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <small>
                {
                  reasonOptions.find((option) => option.value === reason)
                    ?.description
                }
              </small>
            </label>

            <label className={styles.field}>
              <span>Explanation / notes *</span>
              <textarea
                rows={3}
                maxLength={500}
                placeholder="Explain why this stock adjustment is necessary..."
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                required
              />
              <small>{notes.length}/500 characters</small>
            </label>

            <footer className={styles.footer}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleClose}
              >
                Cancel
              </button>

              <button
                type="submit"
                className={styles.primaryButton}
                disabled={
                  productsLoading ||
                  balanceLoading ||
                  quantityBefore === null ||
                  Boolean(balanceError) ||
                  !selectedProduct
                }
              >
                Review adjustment
                <ArrowRight size={17} />
              </button>
            </footer>
          </form>
        )}

        {step === "review" && selectedProduct && selectedBranch && (
          <div className={styles.review}>
            <div className={styles.reviewNotice}>
              This will permanently change the stock balance for{" "}
              <strong>{selectedBranch.name}</strong>. Check the quantities and
              reason before confirming.
            </div>

            <div className={styles.reviewRows}>
              <div>
                <span>Product</span>
                <strong>{selectedProduct.name}</strong>
                <small>SKU: {selectedProduct.sku}</small>
              </div>

              <div>
                <span>Branch</span>
                <strong>{selectedBranch.name}</strong>
              </div>

              <div>
                <span>Reason</span>
                <strong>
                  {
                    reasonOptions.find((option) => option.value === reason)
                      ?.label
                  }
                </strong>
              </div>

              <div>
                <span>Current quantity</span>
                <strong>
                  {formatQuantity(quantityBefore ?? 0, selectedProduct.unit)}
                </strong>
              </div>

              <div>
                <span>Adjustment</span>
                <strong
                  className={
                    quantityDelta > 0
                      ? styles.positiveQuantity
                      : styles.negativeQuantity
                  }
                >
                  {quantityDelta > 0 ? "+" : ""}
                  {formatQuantity(quantityDelta, selectedProduct.unit)}
                </strong>
              </div>

              <div className={styles.resultingBalance}>
                <span>New quantity</span>
                <strong>
                  {formatQuantity(quantityAfter ?? 0, selectedProduct.unit)}
                </strong>
              </div>

              <div>
                <span>Explanation</span>
                <strong>{notes.trim()}</strong>
              </div>
            </div>

            <footer className={styles.footer}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  setError("");
                  setStep("details");
                }}
                disabled={submitting}
              >
                <ArrowLeft size={17} />
                Back
              </button>

              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => void handleConfirm()}
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <LoaderCircle size={17} className={styles.spinning} />
                    Recording...
                  </>
                ) : (
                  <>
                    Confirm adjustment
                    <CheckCircle2 size={17} />
                  </>
                )}
              </button>
            </footer>
          </div>
        )}

        {step === "success" && result && selectedProduct && (
          <div className={styles.success}>
            <div className={styles.successIcon}>
              <CheckCircle2 size={32} />
            </div>

            <h3>Adjustment recorded</h3>

            <p>
              {formatQuantity(
                Math.abs(result.quantityDelta),
                selectedProduct.unit,
              )}{" "}
              {result.quantityDelta > 0 ? "added to" : "removed from"}{" "}
              {selectedProduct.name} at {selectedBranch?.name}.
            </p>

            <div className={styles.quantitySummary}>
              <div>
                <span>Previous quantity</span>
                <strong>
                  {formatQuantity(result.quantityBefore, selectedProduct.unit)}
                </strong>
              </div>

              <div>
                <span>Adjustment</span>
                <strong
                  className={
                    result.quantityDelta > 0
                      ? styles.positiveQuantity
                      : styles.negativeQuantity
                  }
                >
                  {result.quantityDelta > 0 ? "+" : ""}
                  {formatQuantity(result.quantityDelta, selectedProduct.unit)}
                </strong>
              </div>

              <div className={styles.newBalance}>
                <span>New quantity</span>
                <strong>
                  {formatQuantity(result.quantityAfter, selectedProduct.unit)}
                </strong>
              </div>
            </div>

            <button
              type="button"
              className={styles.primaryButton}
              onClick={onClose}
            >
              Done
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
