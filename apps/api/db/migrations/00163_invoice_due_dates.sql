-- +goose Up
-- An unpaid invoice has a due date.
UPDATE invoices SET due_date = invoice_date + COALESCE(fn_terms_days(payment_terms), 30)
WHERE due_date IS NULL AND status IN ('sent', 'overdue');

-- +goose Down
-- The dates stay.
SELECT 1;
