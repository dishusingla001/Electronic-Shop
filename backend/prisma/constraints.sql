-- Constraints complement application validation and protect concurrent writes.
ALTER TABLE "User" ADD CONSTRAINT "User_email_normalized" CHECK (email = lower(email));
ALTER TABLE "Category" ADD CONSTRAINT "Category_not_own_parent" CHECK ("parentId" IS DISTINCT FROM id);
CREATE UNIQUE INDEX "Location_single_default" ON "Location" ("isDefault") WHERE "isDefault" = true;
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_money_valid" CHECK ("priceMinor" >= 0 AND "costMinor" >= 0 AND "taxRateBps" BETWEEN 0 AND 10000);
ALTER TABLE "InventoryBalance" ADD CONSTRAINT "InventoryBalance_nonnegative_available" CHECK ("onHand" >= 0 AND reserved >= 0 AND "onHand" >= reserved);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_nonzero" CHECK ("deltaOnHand" <> 0 OR "deltaReserved" <> 0);
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_quantity_valid" CHECK (quantity BETWEEN 1 AND 99);
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_quantities_valid" CHECK (quantity > 0 AND "receivedQuantity" >= 0 AND "receivedQuantity" <= quantity AND "unitCostMinor" >= 0);
ALTER TABLE "GoodsReceiptItem" ADD CONSTRAINT "GoodsReceiptItem_quantity_positive" CHECK (quantity > 0);
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_total_nonnegative" CHECK ("totalMinor" >= 0);
ALTER TABLE "Order" ADD CONSTRAINT "Order_total_balanced" CHECK ("subtotalMinor" >= 0 AND "taxMinor" >= 0 AND "shippingMinor" >= 0 AND "totalMinor" = "subtotalMinor" + "taxMinor" + "shippingMinor");
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_totals_balanced" CHECK (quantity > 0 AND "unitPriceMinor" >= 0 AND "unitCostMinor" >= 0 AND "taxRateBps" BETWEEN 0 AND 10000 AND "subtotalMinor" = "unitPriceMinor" * quantity AND "taxMinor" = ("subtotalMinor" * "taxRateBps" + 5000) / 10000 AND "totalMinor" = "subtotalMinor" + "taxMinor");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_positive" CHECK ("amountMinor" > 0);
CREATE UNIQUE INDEX "Payment_one_pending_per_order" ON "Payment" ("orderId") WHERE status = 'PENDING';
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_amount_positive" CHECK ("amountMinor" > 0);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_total_balanced" CHECK ("subtotalMinor" >= 0 AND "taxMinor" >= 0 AND "shippingMinor" >= 0 AND "totalMinor" = "subtotalMinor" + "taxMinor" + "shippingMinor");
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_amount_positive" CHECK ("amountMinor" > 0);
ALTER TABLE "Review" ADD CONSTRAINT "Review_rating_valid" CHECK (rating BETWEEN 1 AND 5);
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_lead_days_valid" CHECK ("leadDays" BETWEEN 0 AND 365);
ALTER TABLE "AlertRule" ADD CONSTRAINT "AlertRule_threshold_nonnegative" CHECK (threshold >= 0);
ALTER TABLE "MarketObservation" ADD CONSTRAINT "Observation_price_currency_paired" CHECK (("priceMinor" IS NULL AND currency IS NULL) OR ("priceMinor" >= 0 AND currency IS NOT NULL));
CREATE UNIQUE INDEX "Alert_one_open_rule_entity" ON "Alert" ("ruleId","entityKey") WHERE status = 'OPEN' AND "ruleId" IS NOT NULL;
CREATE UNIQUE INDEX "Alert_one_open_system_entity" ON "Alert" (type,"entityKey") WHERE status = 'OPEN' AND "ruleId" IS NULL;

CREATE FUNCTION "brandmart_immutable_record"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'This business record is immutable'; END;
$$;
CREATE TRIGGER "AuditLog_immutable" BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION "brandmart_immutable_record"();
CREATE TRIGGER "StockMovement_immutable" BEFORE UPDATE OR DELETE ON "StockMovement" FOR EACH ROW EXECUTE FUNCTION "brandmart_immutable_record"();
CREATE TRIGGER "Invoice_immutable" BEFORE UPDATE OR DELETE ON "Invoice" FOR EACH ROW EXECUTE FUNCTION "brandmart_immutable_record"();
CREATE TRIGGER "CreditNote_immutable" BEFORE UPDATE OR DELETE ON "CreditNote" FOR EACH ROW EXECUTE FUNCTION "brandmart_immutable_record"();
CREATE TRIGGER "OrderAddress_immutable" BEFORE UPDATE OR DELETE ON "OrderAddress" FOR EACH ROW EXECUTE FUNCTION "brandmart_immutable_record"();
CREATE FUNCTION "brandmart_order_item_snapshot"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Order item snapshots are immutable'; END IF;
 IF (to_jsonb(NEW) - 'reserved') IS DISTINCT FROM (to_jsonb(OLD) - 'reserved') OR (NOT OLD.reserved AND NEW.reserved) THEN
  RAISE EXCEPTION 'Order item snapshots are immutable';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "OrderItem_snapshot_immutable" BEFORE UPDATE OR DELETE ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION "brandmart_order_item_snapshot"();
