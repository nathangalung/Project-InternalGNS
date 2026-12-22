Feature: Ubah PO rules
  Ubah PO replaces the lines with what the heads send, keeps what the
  gate required once work started, and reopens a delivered PO only
  while its invoice is cancelled and no Pengganti replaces it. The input
  role changes only the purchase data of the stored lines.

  Background:
    Given an authenticated user with id 1
    And the commercial domain is empty

  Scenario: A delivered PO reopens while its invoice is cancelled and locks again after the Pengganti
    Given an accepted quotation
    And the PO has reached "DELIVERED"
    Then the PO lines are locked
    When the user cancels the PO's invoice
    Then the PO lines are open
    When the user resends the stored lines with selling price "120000"
    Then the response status is 200
    When the user issues the Pengganti invoice
    Then the response status is 201
    And the PO lines are locked
    When the user resends the stored lines with selling price "130000"
    Then the PO is refused as locked with "invoicenya dibatalkan dan invoice pengganti belum diterbitkan"
    When the user lists invoice items by quotation
    Then an invoice product line has unit price "120000"

  Scenario: A sent invoice keeps the lines locked
    Given an accepted quotation
    And the PO has reached "DELIVERED"
    When the user sends the invoice
    And the user resends the stored lines with selling price "120000"
    Then the PO is refused as locked with "invoicenya dibatalkan"

  Scenario: A reopened delivered PO keeps one product line with a quantity
    Given an accepted quotation
    And the PO has reached "DELIVERED"
    When the user cancels the PO's invoice
    And the user resends the stored lines with qty "0"
    Then the response status is 422
    And the problem detail mentions "Jumlah semua baris produk masih 0."
    And product line 1 keeps selling price "100000" and qty "2"

  Scenario: A Pengganti waits for the PO data the gate requires
    Given an accepted quotation
    And a sister company of the same holding
    And the PO has reached "DELIVERED"
    When the user cancels the PO's invoice
    And the user moves the PO to the sister company with its narahubung
    Then the response status is 200
    When the sister company's NPWP becomes "12345"
    And the user issues the Pengganti invoice
    Then the gate refuses with the gap "client_npwp"
    And the PO lines are open

  Scenario: Work in progress may zero every quantity but cannot be delivered so
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user resends the stored lines with qty "0"
    Then the response status is 200
    When the user tries to transition the PO to "DELIVERED"
    Then the gate lists exactly these gaps:
      | po | lines_qty | Jumlah semua baris produk masih 0 |
    When the user reads the PO by quotation
    Then the PO status is "ON_PROGRESS"

  Scenario: Work in progress keeps an address for unaddressed goods
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user resends the stored lines with no address anywhere
    Then the response status is 422
    And the problem detail mentions "Alamat pengiriman wajib diisi selama ada baris produk tanpa alamat tujuan."
    When the user resends the stored lines addressed only on the shipping line
    Then the response status is 200

  Scenario: Before work the address may wait
    Given an accepted quotation
    And the PO has reached "UPLOADED"
    When the user resends the stored lines with no address anywhere
    Then the response status is 200

  Scenario: Work in progress keeps every line's vendor and harga beli
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user resends the stored lines without a vendor
    Then the response status is 422
    And the problem detail mentions "Setiap baris produk wajib memiliki vendor dan harga beli."
    When the user resends the stored lines with harga beli "0"
    Then the response status is 422

  Scenario Outline: Shipping days run from 1 to 365
    Given an accepted quotation
    When the user resends the stored lines with shipping days <days>
    Then the response status is <status>

    Examples:
      | days | status |
      | 0    | 422    |
      | 1    | 200    |
      | 365  | 200    |
      | 366  | 422    |

  Scenario: Payment terms and the client reference keep when absent and clear when blank
    Given an accepted quotation with payment terms "Net 30" and client reference "REF-77"
    Then the PO payment terms are "Net 30" and its client reference "REF-77"
    When the user resends the stored lines
    Then the response status is 200
    And the PO payment terms are "Net 30" and its client reference "REF-77"
    When the user resends the stored lines with payment terms "  Net 45  " and client reference "   "
    Then the response status is 200
    And the PO payment terms are "Net 45" and its client reference "<none>"
    Given the PO has reached "DELIVERED"
    Then the invoice payment terms are "Net 45" and its client reference "<none>"
    And the invoice falls due 45 days after its date

  Scenario: The PO carries the quotation's discount steps
    Given an accepted quotation with discount steps "pct 5, pct 5"
    Then the PO discount steps are "pct 5 10000, pct 5 9500"
    And the PO now has the discount "0"
    And the PO total discount is "19500"
    When the user resends the stored lines
    Then the response status is 200
    And the PO discount steps are "pct 5 10000, pct 5 9500"
    Given the PO has reached "DELIVERED"
    When the user reads the PO by quotation
    Then the PO totals equal the invoice totals

  Scenario: A head's percent replaces the steps
    Given an accepted quotation with discount steps "pct 5, nominal 1000"
    When the user resends the stored lines with discount "10"
    Then the response status is 200
    And the PO discount steps are ""
    And the PO now has the discount "10"
    And the PO total discount is "20000"

  Scenario: A nominal step above the product gross is refused
    Given an accepted quotation
    When the user resends the stored lines with a nominal discount of "200000.01"
    Then the response status is 422
    And the PO total discount is "0"

  Scenario: The input role keeps the sale and saves the purchase
    Given an accepted quotation with payment terms "Net 30" and client reference "REF-77"
    And a signed-in "operational_input" user
    When that user resends the stored lines with harga beli "75000" and a new sale
    Then the response status is 200
    And product line 1 keeps selling price "100000" and qty "2"
    And product line 1 is named "Tali Syarat"
    And product line 1 costs "75000"
    And the catalog price of product line 1's vendor is "75000"
    And the PO payment terms are "Net 30" and its client reference "REF-77"
    And the PO now has the discount "0"

  Scenario Outline: The input role neither adds nor drops lines
    Given an accepted quotation shipping to "Dermaga Koja Utara" with a second line going to "Gudang Cakung"
    And a signed-in "operational_input" user
    When that user resends the stored lines <change>
    Then the response status is 403
    And the problem detail mentions "Hanya kepala operasional yang dapat menambah atau menghapus baris PO."
    And product line 2 keeps selling price "50000" and qty "1"

    Examples:
      | change                     |
      | plus a new line            |
      | without the last line      |
      | with a line missing its id |
      | with one line sent twice   |

  Scenario Outline: A guarded write without a usable If-Match changes nothing
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user sends the PO <write> write with If-Match "<header>"
    Then the response status is <status>
    And the PO row version is unchanged

    Examples:
      | write         | header | status |
      | items         | none   | 400    |
      | details       | none   | 400    |
      | notes         | none   | 400    |
      | delivery note | none   | 400    |
      | client        | none   | 400    |
      | items         | abc    | 400    |
      | client        | 1.5    | 400    |
      | items         | 999    | 409    |
      | delivery note | 999    | 409    |
      | client        | 999    | 409    |

  Scenario: A stale Ubah PO names the version conflict
    Given an accepted quotation
    When the user sends the PO items write with If-Match "999"
    Then the response status is 409
    And the problem code is "version_conflict"

  Scenario Outline: A line Ubah PO cannot store is refused on its field
    Given an accepted quotation
    When the user resends product line 1 with <field> "<value>"
    Then the response status is 422
    And the field "<key>" says "<message>"

    Examples:
      | field         | value                 | key                    | message                                   |
      | selling price | 0                     | items[0].sellingPrice  | Harga jual                                |
      | qty           | -1                    | items[0].qty           | Jumlah                                    |
      | item code     | 12345                 | items[0].itemCode      | Kode IMPA                                 |
      | product link  | javascript:alert(1)   | items[0].productUrl    | http                                      |

  Scenario: A typed IMPA code is stored as its six digits
    Given an accepted quotation
    When the user resends product line 1 with item code "IMPA 19 01 05"
    Then the response status is 200
    And product line 1 has the item code "190105"

  Scenario Outline: Ubah PO refuses a line it cannot print or source
    Given an accepted quotation
    When the user <edit>
    Then the response status is 422
    And the problem detail mentions "<message>"
    And product line 1 keeps selling price "100000" and qty "2"

    Examples:
      | edit                                                          | message                                                  |
      | resends no lines                                              | PO harus memiliki minimal satu baris produk.             |
      | resends product line 1 with name "   "                        | Isi nama produk di setiap baris produk.                  |
      | resends product line 1 with a vendor but no product           | Pilih produk yang ditawarkan sebelum memilih vendor.     |
      | resends product line 1 linked to another quotation's line     | Baris quotation tidak termasuk dalam quotation PO ini.   |
      | resends product line 1 with a vendor link of another product  | Vendor ini tidak menyediakan produk tersebut.            |
      | resends product line 1 with unit "OTH"                        | Satuan OTH sudah tidak dipakai.                          |

  Scenario: A line keeps the retired unit it already had
    Given an accepted quotation
    And product line 1 stores the retired unit "OTH"
    When the user resends the stored lines
    Then the response status is 200
    And product line 1 has the unit "OTH"
    When the user resends the stored lines without their ids
    Then the response status is 422
    And the problem detail mentions "Satuan OTH sudah tidak dipakai."

  Scenario: A stored link outlives its vendor, a new pick of it does not
    Given an accepted quotation for a new client and vendor without addresses
    And the line vendor is deactivated
    When the user resends the stored lines
    Then the response status is 200
    When the user resends product line 1 picking the inactive vendor by id
    Then the response status is 422

  Scenario: An unchanged harga beli leaves the catalog price alone
    Given an accepted quotation
    And the line vendor's catalog price becomes "60000"
    When the user resends the stored lines
    Then the response status is 200
    And the catalog price of product line 1's vendor is "60000"
    When the user resends the stored lines with harga beli "55000"
    Then the response status is 200
    And the catalog price of product line 1's vendor is "55000"

  Scenario: The Pengganti bills the PPN choice of the reopened PO
    Given an accepted quotation
    And the PO has reached "DELIVERED"
    When the user cancels the PO's invoice
    And the user resends the stored lines without PPN
    Then the response status is 200
    And the PO grand total is "200000" without PPN
    When the user issues the Pengganti invoice
    Then the response status is 201
    When the user reads the PO by quotation
    Then the PO totals equal the invoice totals

  Scenario: Untaxed shipping on a delivery PO bills the same on the invoice
    Given an accepted quotation
    And the order is delivery only
    When the user resends the stored lines with untaxed shipping of "50000"
    Then the response status is 200
    Given the PO has reached "DELIVERED"
    When the user reads the PO by quotation
    Then the PO totals equal the invoice totals

  Scenario Outline: Each role sees only its own figures on the lines
    Given an accepted quotation
    And a signed-in "<role>" user
    When that user lists PO items
    Then the items <selling> selling prices and <cost> harga beli

    Examples:
      | role              | selling | cost |
      | operational_input | hide    | show |
      | finance_input     | show    | hide |
      | finance           | show    | show |

  Scenario Outline: A total the role cannot see cannot be probed
    Given an accepted quotation
    And a signed-in "<role>" user
    When that user lists POs by <probe>
    Then the response status is <status>

    Examples:
      | role              | probe           | status |
      | operational_input | a minimum total | 403    |
      | operational_input | a maximum total | 403    |
      | operational_input | total order     | 403    |
      | finance_input     | a minimum total | 200    |

  Scenario Outline: A discount Ubah PO cannot read is refused on the field
    Given an accepted quotation
    When the user resends the stored lines with discount "<pct>"
    Then the response status is 422
    And the field "discountPct" says "Diskon harus berupa angka antara 0 dan 100."

    Examples:
      | pct  |
      | abc  |
      | 101  |
      | -1   |
      |      |
