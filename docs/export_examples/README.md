# Export examples

A file of every document and spreadsheet the app exports, made by
`make export-examples` from a single invented sale on a throwaway database
(`gns_examples_test`). Every company, person, number and amount is made
up; nothing comes from `Data/` or production.

The sale: PT Samudra Contoh Nusantara asks for 5 products (COIL, PKT,
TIN, PCS and MTR lines from 2 vendors), with a 5% discount, a shipping
charge and 12% PPN. Quotation Q-00001/GNS/I/2027 is sent and accepted, the PO
gets its file and the client's PO number, goes to ON_PROGRESS and
DELIVERED, a Surat Jalan row gets a note and the line going elsewhere
says where, and invoice INV-00001/GNS/I/2027 is sent. Kas & Bank holds a Masuk and
a Keluar entry. No purchase is recorded, so Laporan Laba shows the PO
as Estimasi at its planned harga beli.

| File | Route | What it is |
| --- | --- | --- |
| `quotation.pdf` | `GET /api/v1/quotations/{id}/pdf` | Quotation PDF |
| `purchase-list.pdf` | `GET /api/v1/purchases/by-po/{id}/pdf` | Purchase list of a PO, no prices, PDF |
| `delivery-note.pdf` | `GET /api/v1/purchase-orders/{id}/delivery-note.pdf` | Surat Jalan (delivery note) PDF |
| `po-labels.xlsx` | `GET /api/v1/purchase-orders/{id}/labels.xlsx` | Label rows of a PO (Unduh Label) |
| `invoice.pdf` | `GET /api/v1/invoices/{id}/pdf` | Invoice PDF |
| `coretax-tax-invoice.xml` | `GET /api/v1/invoices/{id}/coretax.xml` | Coretax XML of an invoice |
| `quotation-export.xlsx` | `GET /api/v1/quotations/export.xlsx` | Quotation list (Ekspor Excel) |
| `purchase-order-export.xlsx` | `GET /api/v1/purchase-orders/export.xlsx` | PO and delivery note list (Ekspor Excel) |
| `invoice-export.xlsx` | `GET /api/v1/invoices/export.xlsx` | Invoice list (Ekspor Excel), the payment reminder source |
| `coretax-export.xlsx` | `GET /api/v1/invoices/coretax.xlsx` | Coretax bulk import workbook |
| `dashboard-export.xlsx` | `GET /api/v1/dashboard/export.xlsx?from=2027-01-01&to=2028-01-01` | Financial dashboard (Ekspor Excel) |
| `cash-entries-export.xlsx` | `GET /api/v1/cash-entries/export.xlsx` | Kas & Bank (Ekspor Excel) |
| `tax-recap-export.xlsx` | `GET /api/v1/tax-recap/export.xlsx` | Rekap Pajak (Ekspor Excel) |
| `profit-report-export.xlsx` | `GET /api/v1/profit/report/export.xlsx` | Laporan Laba (Ekspor Excel), profit per PO |

Regenerate after a template or export change with `make export-examples`
(needs `make deps-up` and lualatex). The dates are the day it ran.
