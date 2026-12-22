Feature: Invoice edges
  Numbering from the delivery note, payment, recipient, descriptions,
  due dates, Coretax and role limits, each at its boundary.

  Background:
    Given an authenticated user with id 1
    And the commercial domain is empty

  # Numbering

  Scenario: The invoice bills under its delivery note's number
    Given a delivered purchase order
    Then the invoice number carries the delivery note number

  Scenario: Each Pengganti counts the invoices of its PO
    Given a delivered purchase order
    When the user transitions the invoice through "sent,cancelled"
    And the user replaces the invoice
    Then the response status is 201
    And the newest invoice number is the first number with " Rev.1"
    When the user follows the Pengganti invoice
    And the user transitions the invoice through "cancelled"
    And the user replaces the invoice
    Then the response status is 201
    And the newest invoice number is the first number with " Rev.2"
    And the newest invoice replaces the number with " Rev.1"

  Scenario: A PO cancelled after its note leaves that number unbilled
    Given a purchase order in progress with its delivery note issued
    When the purchase order is cancelled
    And a delivered purchase order
    Then the invoice number follows the cancelled note by one
    And no invoice carries the cancelled note's number

  Scenario: A note in an older format bills from the note counter
    Given a delivered purchase order whose note was issued as "SJ-0042/GNS/2025"
    Then the purchase order keeps the delivery note "SJ-0042/GNS/2025"
    And the invoice number is in the current format
    When a purchase order in progress with its delivery note issued
    Then the issued note follows the invoice number by one

  # Paid move

  Scenario Outline: The paid day is checked against today and the invoice date
    Given a delivered purchase order
    When the user updates the invoice dates to invoice "<invoiceDay>" due "<dueDay>"
    And the user transitions the invoice through "sent"
    And the user marks the invoice paid on "<paidDay>"
    Then the response status is <status>
    And the problem field "<field>" is set

    Examples:
      | invoiceDay | dueDay   | paidDay   | status | field    |
      | today-10   | today+20 | today+1   | 422    | paidDate |
      | today-10   | today+20 | today-11  | 422    | paidDate |
      | today-10   | today+20 | today-10  | 204    |          |
      | today-10   | today+20 | today     | 204    |          |
      | today-40   | today-10 | today-20  | 204    |          |

  Scenario: A paid day lands on that WIB day
    Given a delivered purchase order
    When the user updates the invoice dates to invoice "today-10" due "today+20"
    And the user transitions the invoice through "sent"
    And the user marks the invoice paid on "today-3"
    Then the response status is 204
    And the invoice was paid on "today-3"

  Scenario: A paid move without a day pays today
    Given a delivered purchase order
    When the user transitions the invoice through "sent,paid"
    Then the invoice was paid on "today"

  Scenario: A paid day on another move is refused
    Given a delivered purchase order
    When the user sends the invoice with a paid day "today"
    Then the response status is 422
    And the problem field "paidDate" is set
    And the invoice history is ""

  Scenario Outline: Marking a paid invoice paid again
    Given a delivered purchase order
    When the user updates the invoice dates to invoice "today-10" due "today+20"
    And the user transitions the invoice through "sent"
    And the user marks the invoice paid on "today-2"
    And the user marks the invoice paid <again>
    Then the response status is <status>
    And the invoice history is "draft>sent,sent>paid"
    And the invoice was paid on "today-2"

    Examples:
      | again                         | status |
      | without a day                 | 204    |
      | on "today-2"                  | 204    |
      | on "today-1"                  | 422    |
      | with a payment proof          | 422    |

  Scenario Outline: Finance input must attach its proof in the payment folder
    Given a delivered purchase order
    When the user transitions the invoice through "sent"
    And finance input marks the invoice paid with the proof "<key>"
    Then the response status is <status>
    And the problem field "<field>" is set

    Examples:
      | key                                   | status | field           |
      |                                       | 422    | paymentProofKey |
      | invoices/{id}/payment/bukti.pdf       | 204    |                 |
      | invoices/{id}/bukti.pdf               | 422    | paymentProofKey |
      | invoices/{id}/payment/arsip/bukti.pdf | 422    | paymentProofKey |
      | invoices/{other}/payment/bukti.pdf    | 422    | paymentProofKey |
      | invoices/{id}/payment/bukti.exe       | 422    | paymentProofKey |
      | invoices/{id}/payment/../../{other}/payment/bukti.pdf | 422 | paymentProofKey |

  Scenario: A proof on a cancel is refused
    Given a delivered purchase order
    When the user cancels the invoice with the proof "invoices/{id}/payment/bukti.pdf"
    Then the response status is 422
    And the problem field "paymentProofKey" is set
    And the invoice history is ""

  # Cancel and Pengganti

  Scenario: An invoice without a PO cannot be cancelled
    Given a delivered purchase order
    And the invoice loses its purchase order
    Then the invoice detail offers "sent:Dikirim"
    When the user cancels the invoice with reason "Salah alamat penagihan"
    Then the response status is 422
    And the problem detail is "Invoice tanpa PO tidak dapat dibatalkan karena invoice penggantinya tidak dapat diterbitkan."
    And the invoice history is ""

  Scenario: A Pengganti waits for a deactivated narahubung to be fixed
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the user transitions the invoice through "cancelled"
    And narahubung "Ibu Sari Penagihan" is deactivated
    And the user replaces the invoice
    Then the response status is 422
    And the problem code is "po_incomplete"
    And the problem lists a "client" issue missing "contact_inactive"
    And the invoice offers a replacement
    When narahubung "Ibu Sari Penagihan" is reactivated
    And the user replaces the invoice
    Then the response status is 201

  Scenario Outline: Only a cancelled invoice is replaced
    Given a delivered purchase order
    When the user transitions the invoice through "<path>"
    And the user replaces the invoice
    Then the response status is 422
    And the problem detail is "Hanya invoice yang dibatalkan yang dapat diganti."

    Examples:
      | path      |
      | draft     |
      | sent,paid |

  Scenario: Replacing an unknown invoice is not found
    Given a delivered purchase order
    When the user replaces invoice 999999
    Then the response status is 404

  # Terlambat and Menunggu Pengganti

  Scenario Outline: Terlambat starts the day after the due date
    Given a delivered purchase order
    When the user updates the invoice dates to invoice "today-30" due "<due>"
    And the user transitions the invoice through "<path>"
    And the user reads the invoice by quotation
    Then the invoice reads effective status "<effective>"
    When the user reads the invoice summary
    Then the invoice summary counts <draft> draft, <sent> sent and <overdue> overdue

    Examples:
      | due     | path  | effective | draft | sent | overdue |
      | today   | sent  | sent      | 0     | 1    | 0       |
      | today-1 | sent  | overdue   | 0     | 0    | 1       |
      | today-1 | draft | draft     | 1     | 0    | 0       |

  Scenario: Menunggu Pengganti follows the newest cancelled invoice
    Given a delivered purchase order
    When the user transitions the invoice through "sent,cancelled"
    Then the invoice summary awaits 1 replacement
    And the invoices awaiting a replacement are exactly the invoice
    When the user replaces the invoice
    Then the invoice summary awaits 0 replacements
    And the invoices awaiting a replacement are none
    When the user follows the Pengganti invoice
    And the user transitions the invoice through "cancelled"
    Then the invoice summary awaits 1 replacement
    And the invoices awaiting a replacement are exactly the invoice

  # Recipient

  Scenario: The recipient moves between narahubung and the company
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    Then the invoice recipient is narahubung "Ibu Sari Penagihan"
    When the user sets the invoice recipient to narahubung "Bp. Joko Keuangan"
    Then the response status is 200
    And the invoice recipient is narahubung "Bp. Joko Keuangan"
    And the last history entry is "draft>draft" noting "Penerima diganti menjadi Bp. Joko Keuangan"
    When the user sets the invoice recipient to the company email
    Then the response status is 200
    And the invoice recipient is the company
    And the last history entry is "draft>draft" noting "Penerima diganti menjadi email perusahaan"
    When the user sets the invoice recipient to nobody
    Then the response status is 200
    And the invoice recipient is nobody
    And the last history entry is "draft>draft" noting "Penerima dikosongkan"

  Scenario: Choosing the same recipient again changes nothing
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the user sets the invoice recipient to narahubung "Ibu Sari Penagihan"
    Then the response status is 200
    And the invoice history is ""
    And the invoice row version is unchanged by the save

  Scenario Outline: A recipient the invoice cannot take is refused
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    And narahubung "Bp. Joko Keuangan" is deactivated
    When the user sets the invoice recipient to <choice>
    Then the response status is 422
    And the problem field "contactId" is set
    And the invoice recipient is narahubung "Ibu Sari Penagihan"
    And the invoice history is ""

    Examples:
      | choice                                                   |
      | narahubung "Bp. Restu Umar Singgih"                      |
      | narahubung "Bp. Joko Keuangan"                           |
      | narahubung "Ibu Sari Penagihan" and the company email    |

  Scenario: A paid invoice still changes its recipient
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the user transitions the invoice through "sent,paid"
    And the user sets the invoice recipient to the company email
    Then the response status is 200
    And the last history entry is "paid>paid" noting "Penerima diganti menjadi email perusahaan"
    When the user reads the invoice by quotation
    Then the invoice status is "paid"

  Scenario: A cancelled invoice keeps its recipient
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the user transitions the invoice through "cancelled"
    And the user sets the invoice recipient to narahubung "Bp. Joko Keuangan"
    Then the response status is 409
    And the invoice recipient is narahubung "Ibu Sari Penagihan"

  Scenario Outline: The recipient save needs the current version
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the user sets the invoice recipient to the company email <version>
    Then the response status is <status>
    And the invoice recipient is narahubung "Ibu Sari Penagihan"

    Examples:
      | version              | status |
      | without a version    | 400    |
      | with a stale version | 409    |

  # Descriptions

  Scenario Outline: A line description is at most 500 characters
    Given a delivered purchase order
    When the user describes invoice line 1 with <count> of "<char>"
    Then the response status is <status>
    And the problem field "<field>" is set

    Examples:
      | count | char | status | field                |
      | 500   | a    | 200    |                      |
      | 501   | a    | 422    | lines[0].description |
      | 500   | é    | 200    |                      |
      | 501   | 日   | 422    | lines[0].description |

  Scenario: A description is trimmed and an empty one is kept as empty
    Given a delivered purchase order
    When the user describes invoice line 1 as "   Kirim ke gudang Cilincing   "
    Then the response status is 200
    And invoice line 1 is described as "Kirim ke gudang Cilincing"
    When the user describes invoice line 1 as "    "
    Then the response status is 200
    And invoice line 1 is described as ""

  Scenario Outline: A filed invoice keeps its descriptions
    Given a delivered purchase order
    When the user transitions the invoice through "<path>"
    And the user describes invoice line 1 as "Terlambat dikirim"
    Then the response status is 409
    And invoice line 1 has no description

    Examples:
      | path      |
      | sent,paid |
      | cancelled |

  Scenario: A line of another invoice is refused
    Given a delivered purchase order
    When the user transitions the invoice through "cancelled"
    And the user replaces the invoice
    And the user follows the Pengganti invoice
    And the user describes the cancelled invoice's line on the Pengganti
    Then the response status is 422
    And the problem detail is "Baris ini bukan baris invoice ini. Muat ulang halaman."

  Scenario: One line sent twice is refused
    Given a delivered purchase order
    When the user describes invoice line 1 twice in one save
    Then the response status is 422
    And the problem field "lines[1].lineId" is set

  # Payment terms

  Scenario Outline: Payment terms set the due date
    Given a delivered purchase order with payment terms "<terms>"
    When the user reads the invoice by quotation
    Then the invoice is due <days> days after its date
    And the invoice due date <defaulted> the 30 day default

    Examples:
      | terms                         | days | defaulted |
      | Net 45                        | 45   | skips     |
      | NET30                         | 30   | skips     |
      | net30days                     | 30   | skips     |
      | Net 7 Days                    | 7    | skips     |
      | 1 day                         | 1    | skips     |
      | 365 days                      | 365  | skips     |
      | 366 days                      | 30   | uses      |
      | 0 days                        | 30   | uses      |
      | 400 days                      | 30   | uses      |
      | Net 1000                      | 30   | uses      |
      | 14 hari kerja                 | 20   | skips     |
      | 30 HARI KERJA                 | 42   | skips     |
      | 10 business days              | 14   | skips     |
      | 14 Working Days               | 20   | skips     |
      | Net 30 working days           | 42   | skips     |
      | Payment 30 days               | 30   | skips     |
      | 14 days after delivery        | 14   | skips     |
      | DP 50%, sisa 14 hari          | 14   | skips     |
      | Payment in Advance            | 30   | uses      |
      | TRANSFER - CASH               | 30   | uses      |
      | Pembayaran   21   HARI        | 21   | skips     |

  Scenario: A due date moved by hand is no longer the default
    Given a delivered purchase order with payment terms "Payment in Advance"
    When the user reads the invoice by quotation
    Then the invoice due date uses the 30 day default
    When the user updates the invoice dates to invoice "today" due "today+10"
    And the user reads the invoice by quotation
    Then the invoice due date skips the 30 day default

  # Coretax

  Scenario Outline: Coretax refuses a buyer it cannot file
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the user transitions the invoice through "<path>"
    And <change>
    And the user exports the invoice to Coretax
    Then the Coretax export is refused for "<reason>"
    And the invoice was never exported to Coretax

    Examples:
      | path      | change                                         | reason       |
      | sent      | the invoice was filed without a buyer NPWP     | npwp_missing |
      | sent      | the scenario client's TKU moves to another NPWP | tku_mismatch |
      | sent,paid | the invoice was filed without a buyer NPWP     | paid         |
      | sent,paid | the scenario client's TKU moves to another NPWP | paid         |

  Scenario: The bulk workbook refuses as one, naming every invoice
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    And the invoice was filed without a buyer NPWP
    And a delivered purchase order
    When the user exports the Coretax workbook
    Then the response status is 422
    And the problem code is "coretax_refused"
    And the workbook refusal names 1 invoice for "npwp_missing"
    And the invoice was never exported to Coretax

  Scenario Outline: Coretax files no void or untaxed invoice
    Given a delivered purchase order <kind> PPN
    When the user transitions the invoice through "<path>"
    And the user exports the invoice to Coretax
    Then the response status is 422
    And the problem detail is "<detail>"
    And the invoice was never exported to Coretax

    Examples:
      | kind        | path      | detail                                                                     |
      | with        | cancelled | Invoice yang dibatalkan tidak dapat diekspor ke Coretax.                     |
      | without     | sent      | Invoice tanpa PPN tidak dibuat faktur pajak, jadi tidak diekspor ke Coretax. |

  Scenario: A second export keeps the first export day
    Given a delivered purchase order
    When the user exports the invoice to Coretax
    Then the response status is 200
    And the invoice records its first Coretax export
    When the user lists invoices exported to Coretax
    Then the invoice list is exactly the invoice
    When the user exports the invoice to Coretax
    Then the response status is 200
    And the Coretax export stamp is unchanged
    When the user transitions the invoice through "cancelled"
    And the user replaces the invoice
    And the user reads the invoice by quotation
    Then the Pengganti says its predecessor went to Coretax
    When the user lists invoices exported to Coretax
    Then the invoice list is empty

  # Shipping bills only with delivery.
  Scenario Outline: Shipping bills only with delivery, untaxed is no faktur line
    Given a delivered <kind> purchase order of 2 units at 100000 with shipping 50000 <taxed>
    When the user exports the invoice to Coretax
    Then the response status is 200
    And the Coretax export files <lines> lines
    And the invoice PPN is <ppn>

    Examples:
      | kind     | taxed           | lines | ppn   |
      | goods    | taxed           | 1     | 22000 |
      | goods    | without its PPN | 1     | 22000 |
      | delivery | taxed           | 2     | 27500 |
      | delivery | without its PPN | 1     | 22000 |

  # Discount snapshot

  Scenario: Stepped discounts are snapshotted with their amounts
    Given a delivered purchase order of 1 unit at 1000000 with discount steps "pct:5,pct:5,nominal:2500"
    When the user reads the invoice by quotation
    Then the invoice discount steps read "pct:5=50000,pct:5=47500,nominal:2500=2500"
    And the invoice total discount is 100000
    And the invoice carries no discount percent

  Scenario: A percent discount reads over the product gross only
    Given a delivered purchase order of 2 units at 100000 with a 10 percent discount and shipping 50000
    When the user reads the invoice by quotation
    Then the invoice total discount is 20000
    And the invoice discount percent is 10

  # Roles

  Scenario Outline: Harga beli on invoice lines by role
    Given a delivered purchase order
    When the user acts as <role>
    And the user lists invoice items
    Then the response status is 200
    And the invoice items <shows> harga beli

    Examples:
      | role         | shows |
      | finance_input | hide  |
      | finance      | show  |
      | superadmin   | show  |

  Scenario Outline: Finance input only records payment
    Given a delivered purchase order
    When the user acts as finance_input
    And the user calls <method> "<path>"
    Then the response status is 403
    When the user acts as superadmin
    And the user reads the invoice by quotation
    Then the invoice status is "draft"
    And the invoice history is ""

    Examples:
      | method | path                         |
      | PATCH  | /invoices/{id}/dates         |
      | PATCH  | /invoices/{id}/descriptions  |
      | PATCH  | /invoices/{id}/contact       |
      | POST   | /invoices/{id}/replacement   |
      | PATCH  | /invoices/{id}/attachment    |

  Scenario Outline: Finance input moves nothing but Dibayar
    Given a delivered purchase order
    When the user transitions the invoice through "<path>"
    And the user acts as finance_input
    And the user tries to transition the invoice to "<target>"
    Then the response status is 403

    Examples:
      | path  | target    |
      | draft | sent      |
      | sent  | cancelled |

  Scenario: Finance input is offered only Dibayar and no Pengganti
    Given a delivered purchase order
    When the user transitions the invoice through "sent"
    And the user acts as finance_input
    Then the invoice detail offers "paid:Dibayar"
    When the user acts as superadmin
    And the user transitions the invoice through "cancelled"
    And the user acts as finance_input
    Then the invoice withholds a replacement

  # WIB day boundary

  Scenario Outline: The paid day is the WIB day of the instant sent
    Given a delivered purchase order
    When the user updates the invoice dates to invoice "today-10" due "today+20"
    And the user transitions the invoice through "sent"
    And the user marks the invoice paid at the instant "<instant>"
    Then the response status is <status>
    And the problem field "<field>" is set

    Examples:
      | instant              | status | field    |
      | today-1T18:00:00Z    | 204    |          |
      | todayT16:59:59Z      | 204    |          |
      | todayT17:00:00Z      | 422    | paidDate |

  Scenario: A repeat paid day sent as another instant of that WIB day changes nothing
    Given a delivered purchase order
    When the user updates the invoice dates to invoice "today-10" due "today+20"
    And the user transitions the invoice through "sent"
    And the user marks the invoice paid on "today-2"
    And the user marks the invoice paid at the instant "today-3T20:00:00Z"
    Then the response status is 204
    And the invoice was paid on "today-2"
    And the invoice history is "draft>sent,sent>paid"

  # Buyer and recipient across a Pengganti

  Scenario: A client edit never restates an issued invoice, the Pengganti takes it
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the scenario client is renamed "PT Uji Penagihan Baru" at "Jl. Yos Sudarso No. 9, Jakarta Utara"
    And the user reads the invoice by quotation
    Then the invoice buyer reads "PT Uji Penagihan Edge" at "Jl. Pluit Raya No. 7, Jakarta Utara"
    When the user transitions the invoice through "cancelled"
    And the user replaces the invoice
    And the user reads the invoice by quotation
    Then the invoice buyer reads "PT Uji Penagihan Baru" at "Jl. Yos Sudarso No. 9, Jakarta Utara"
    When the user reads the invoice by id
    Then the invoice buyer reads "PT Uji Penagihan Edge" at "Jl. Pluit Raya No. 7, Jakarta Utara"

  Scenario: A Pengganti keeps the company as recipient
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the user sets the invoice recipient to the company email
    And the user transitions the invoice through "cancelled"
    And the user replaces the invoice
    And the user follows the Pengganti invoice
    Then the invoice recipient is the company

  Scenario: A Pengganti keeps an emptied recipient
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the user sets the invoice recipient to nobody
    And the user transitions the invoice through "cancelled"
    And the user replaces the invoice
    And the user follows the Pengganti invoice
    Then the invoice recipient is nobody

  Scenario: A Pengganti on another client bills it and its narahubung
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order
    When the user sets the invoice recipient to the company email
    And the user transitions the invoice through "cancelled"
    And the purchase order moves to the scenario client with narahubung "Bp. Joko Keuangan"
    Then the response status is 200
    When the user replaces the invoice
    Then the response status is 201
    When the user follows the Pengganti invoice
    Then the invoice recipient is narahubung "Bp. Joko Keuangan"
    When the user reads the invoice by quotation
    Then the invoice buyer reads "PT Uji Penagihan Edge" at "Jl. Pluit Raya No. 7, Jakarta Utara"
    And the newest invoice number is the first number with " Rev.1"
    When the user reads the replaced invoice
    Then the invoice buyer reads "PT. IMC Ship Management" at "Jakarta Selatan"

  Scenario: A deactivated recipient still names the invoice's narahubung
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When narahubung "Ibu Sari Penagihan" is deactivated
    Then the invoice recipient is narahubung "Ibu Sari Penagihan"

  Scenario: An unknown narahubung is refused
    Given a delivered purchase order
    When the user sets the invoice recipient to narahubung id 999999
    Then the response status is 422
    And the problem field "contactId" is set

  # Lists

  Scenario: Rev.10 sorts after Rev.9
    Given a delivered purchase order
    When the invoice is cancelled and replaced 10 times
    And the user lists invoices by number ascending
    Then the listed numbers run from the first number through " Rev.10"

  Scenario Outline: A month search matches the invoice's own period
    Given a delivered purchase order
    When the user searches invoices for "<query>"
    Then the invoice list <result>

    Examples:
      | query               | result               |
      | this month roman    | is exactly the invoice |
      | this month number   | is exactly the invoice |
      | other month roman   | is empty             |

  # Coretax bulk stamping

  Scenario: The workbook stamps only the invoices it files
    Given a delivered purchase order without PPN
    And the untaxed invoice is kept aside
    And a delivered purchase order with PPN
    When the user exports the Coretax workbook
    Then the response status is 200
    And the invoice records its first Coretax export
    And the untaxed invoice was never exported to Coretax

  Scenario: A Pengganti files as a Normal faktur under its own number
    Given a delivered purchase order
    When the user transitions the invoice through "cancelled"
    And the user replaces the invoice
    And the user follows the Pengganti invoice
    And the user exports the invoice to Coretax
    Then the response status is 200
    And the Coretax faktur is "Normal" referring to the first number with " Rev.1"

  # Descriptions edges

  Scenario Outline: A description save names the bad part
    Given a delivered purchase order
    When the user saves descriptions <body>
    Then the response status is 422
    And the problem field "<field>" is set

    Examples:
      | body                | field           |
      | with no lines       | lines           |
      | for line id 0       | lines[0].lineId |

  # Ubah PO between cancel and Pengganti

  Scenario: The Pengganti bills what Ubah PO corrected, then locks the lines
    Given a delivered purchase order
    When the user transitions the invoice through "cancelled"
    And Ubah PO sets the quantity to 3 and the terms to "Net 14"
    Then the response status is 200
    When the user replaces the invoice
    Then the response status is 201
    When the user follows the Pengganti invoice
    Then the invoice bills 3 units
    When the user reads the invoice by quotation
    Then the invoice payment terms read "Net 14"
    And the invoice is due 14 days after its date
    When Ubah PO sets the quantity to 4 and the terms to "Net 21"
    Then the response status is 409
    And the problem code is "po_locked"
    When the user reads the replaced invoice
    Then the invoice is due 30 days after its date
    And the user follows the replaced invoice
    And the invoice bills 2 units

  # Cancel reasons and roles

  Scenario: A blank cancel reason is refused, a padded one is trimmed
    Given a delivered purchase order
    When the user cancels the invoice with reason "    "
    Then the response status is 422
    And the problem detail is "Alasan pembatalan invoice wajib diisi."
    When the user cancels the invoice with reason "  Salah NPWP pembeli  "
    Then the response status is 204
    And the last history entry carries the reason "Salah NPWP pembeli"

  Scenario: The finance head issues the Pengganti
    Given a delivered purchase order
    When the user transitions the invoice through "cancelled"
    And the user acts as finance
    And the user replaces the invoice
    Then the response status is 201

  Scenario: A TKU typed with separators still matches the NPWP
    Given a scenario client with narahubung "Ibu Sari Penagihan" and "Bp. Joko Keuangan"
    And a delivered purchase order for the scenario client with narahubung "Ibu Sari Penagihan"
    When the scenario client's TKU is typed "0612.3456.7890.1002 000000"
    And the user exports the invoice to Coretax
    Then the response status is 200
