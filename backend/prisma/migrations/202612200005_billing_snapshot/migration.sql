ALTER TABLE "Order" ADD COLUMN "customerName" VARCHAR(100) NOT NULL DEFAULT '';
UPDATE "Order" o SET "customerName"=c.name FROM "Customer" c WHERE c.id=o."customerId";
ALTER TABLE "Order" ALTER COLUMN "customerName" DROP DEFAULT;
CREATE FUNCTION "brandmart_order_snapshot"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Orders are retained business records'; END IF;
 IF (to_jsonb(NEW) - ARRAY['status','paidAt','updatedAt','expiresAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','paidAt','updatedAt','expiresAt']) THEN
  RAISE EXCEPTION 'Order financial and customer snapshots are immutable';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "Order_snapshot_immutable" BEFORE UPDATE OR DELETE ON "Order" FOR EACH ROW EXECUTE FUNCTION "brandmart_order_snapshot"();
