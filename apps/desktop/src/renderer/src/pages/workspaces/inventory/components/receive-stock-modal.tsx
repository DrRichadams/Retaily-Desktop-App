import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  LoaderCircle,
  Package,
  X,
} from "lucide-react";

import { inventoryService } from "../../../../services/inventory.service";
import { productsService } from "../../../../services/products.service";
import styles from "./receive-stock-modal.module.scss";

interface ReceiveStockModalProps {
  branches: RetailyBranch[];
  defaultBranchId?: string;
  onClose: () => void;
  onSuccess: () => void;
}

type ModalStep = "details" | "review" | "success";

interface ReceiveResult {
  movementId: string;
  branchId: string;
  productId: string;
  quantityReceived: number;
  quantityBefore: number;
  quantityAfter: number;
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

function formatQuantity(quantity: number, unit: string) {
  return `${new Intl.NumberFormat().format(quantity)} ${unit || "units"}`;
}

export default function ReceiveStockModal({
  branches,
  defaultBranchId = "",
  onClose,
  onSuccess,
}: ReceiveStockModalProps) {
  const [step, setStep] = useState<ModalStep>("details");

  const [products, setProducts] = useState<RetailyProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState("");
  const [productSearch, setProductSearch] = useState("");

  const [branchId, setBranchId] = useState(defaultBranchId);
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ReceiveResult | null>(null);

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

  function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    const parsedQuantity = Number(quantity);

    if (!branchId || !selectedBranch) {
      setError("Please select a receiving branch.");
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
      setError("Enter a valid quantity greater than zero.");
      return;
    }

    if (reference.trim().length > 100) {
      setError("Reference must be 100 characters or fewer.");
      return;
    }

    if (notes.trim().length > 500) {
      setError("Notes must be 500 characters or fewer.");
      return;
    }

    setStep("review");
  }

  async function handleConfirm() {
    if (!selectedProduct || !selectedBranch || submitting) return;

    setSubmitting(true);
    setError("");

    try {
      const response = await inventoryService.receiveStock({
        branchId,
        productId,
        quantity: Number(quantity),
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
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
        aria-labelledby="receive-stock-title"
      >
        <header className={styles.header}>
          <div className={styles.headerIcon}>
            <Package size={21} />
          </div>

          <div className={styles.headerText}>
            <h2 id="receive-stock-title">
              {step === "success" ? "Stock received" : "Receive stock"}
            </h2>
            <p>
              {step === "details" && "Record incoming stock for a branch."}
              {step === "review" && "Review the details before confirming."}
              {step === "success" &&
                "The stock receipt was recorded successfully."}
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
              <span>Receiving branch *</span>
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
              <label htmlFor="receive-product-search">Product *</label>
              <input
                id="receive-product-search"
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

            <label className={styles.field}>
              <span>Quantity received *</span>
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
              <span>
                Reference <small>(optional)</small>
              </span>
              <input
                type="text"
                maxLength={100}
                placeholder="e.g. Supplier invoice number"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span>
                Notes <small>(optional)</small>
              </span>
              <textarea
                rows={3}
                maxLength={500}
                placeholder="Add any additional details..."
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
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
                  productsLoading || branches.length === 0 || !selectedProduct
                }
              >
                Review receipt
                <ArrowRight size={17} />
              </button>
            </footer>
          </form>
        )}

        {step === "review" && selectedProduct && selectedBranch && (
          <div className={styles.review}>
            <div className={styles.reviewNotice}>
              Check these details carefully. Confirming will add this quantity
              to the selected branch's stock.
            </div>

            <div className={styles.reviewRows}>
              <div>
                <span>Product</span>
                <strong>{selectedProduct.name}</strong>
                <small>SKU: {selectedProduct.sku}</small>
              </div>
              <div>
                <span>Receiving branch</span>
                <strong>{selectedBranch.name}</strong>
              </div>
              <div>
                <span>Quantity received</span>
                <strong className={styles.reviewQuantity}>
                  {formatQuantity(Number(quantity), selectedProduct.unit)}
                </strong>
              </div>
              {reference.trim() && (
                <div>
                  <span>Reference</span>
                  <strong>{reference.trim()}</strong>
                </div>
              )}
              {notes.trim() && (
                <div>
                  <span>Notes</span>
                  <strong>{notes.trim()}</strong>
                </div>
              )}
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
                    Confirm receipt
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

            <h3>Stock receipt recorded</h3>
            <p>
              {formatQuantity(result.quantityReceived, selectedProduct.unit)} of{" "}
              {selectedProduct.name} received at {selectedBranch?.name}.
            </p>

            <div className={styles.quantitySummary}>
              <div>
                <span>Previous quantity</span>
                <strong>
                  {formatQuantity(result.quantityBefore, selectedProduct.unit)}
                </strong>
              </div>
              <div>
                <span>New quantity</span>
                <strong className={styles.newQuantity}>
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
