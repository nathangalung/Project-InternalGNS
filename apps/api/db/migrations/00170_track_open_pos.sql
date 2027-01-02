-- +goose Up
-- Open POs still need purchases.
UPDATE purchase_orders SET purchase_tracked = TRUE
WHERE status IN ('PENDING', 'UPLOADED', 'ON_PROGRESS') AND NOT purchase_tracked;
COMMENT ON COLUMN purchase_orders.purchase_tracked IS
  'TRUE when the PO is costed from purchases and stock. POs closed before 00170 and made before 00143 are FALSE.';

-- +goose Down
-- The flags stay as they are.
COMMENT ON COLUMN purchase_orders.purchase_tracked IS
  'TRUE when the PO is costed from purchases and stock. POs before 00143 are FALSE.';
