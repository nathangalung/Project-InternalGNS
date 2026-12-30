Feature: Record a seller nota
  A purchase is one seller nota: vendor, date, nota number, ongkir and
  lines. The ongkir is spread over the lines by value, so each line has a
  harga modal per satuan. A nota is edited only while Dipesan.

  Background:
    Given vendor "Toko Jaya" exists
    And a PO needs 10 "Tali Tambang" at harga beli "1000" and harga jual "1500"
    And a PO needs 5 "Cat Besi" at harga beli "2000" and harga jual "3000"

  Scenario: Record a purchase as Dipesan
    When I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with ongkir "0":
      | product     | qty | price | for |
      | Tali Tambang | 10 | 1000  | PO  |
    Then the response status is 201
    And purchase "PB 1" is Dipesan
    And the PO line of "Tali Tambang" has 10 ordered and 0 received

  Scenario: Receive spreads ongkir by value
    When I record and receive purchase "PB 1" from "Toko Jaya" on "2026-12-01" with ongkir "3000":
      | product      | qty | price | for |
      | Tali Tambang | 10  | 1000  | PO  |
      | Cat Besi     | 5   | 4000  | PO  |
    Then the response status is 201
    And purchase "PB 1" is Diterima
    And purchase "PB 1" line 1 carries ongkir "1000" and harga modal "1100"
    And purchase "PB 1" line 2 carries ongkir "2000" and harga modal "4400"
    And the PO line of "Tali Tambang" has 0 ordered and 10 received at cost "11000"

  Scenario: Receiving waits for the nota file
    Given I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with ongkir "0":
      | product      | qty | price | for |
      | Tali Tambang | 10  | 1000  | PO  |
    When I receive purchase "PB 1"
    Then the field "receipt" is refused with "Unggah berkas nota dulu sebelum barang diterima."
    And purchase "PB 1" is Dipesan
    Given purchase "PB 1" has its nota file
    When I receive purchase "PB 1"
    Then the response status is 200
    And purchase "PB 1" is Diterima

  Scenario: Edit is refused once received
    Given I record and receive purchase "PB 1" from "Toko Jaya" on "2026-12-01" with ongkir "0":
      | product      | qty | price | for |
      | Tali Tambang | 10  | 1000  | PO  |
    When I edit purchase "PB 1" setting ongkir to "500"
    Then the response status is 409
    And the problem detail is "Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah."

  Scenario: Stale If-Match is refused
    Given I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with ongkir "0":
      | product      | qty | price | for |
      | Tali Tambang | 10  | 1000  | PO  |
    And someone else edits purchase "PB 1" setting ongkir to "100"
    When I receive purchase "PB 1"
    Then the response status is 409
    And the problem code is "version_conflict"
    And purchase "PB 1" is Dipesan

  Scenario: One nota number per vendor
    Given I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with nota "INV-9" and ongkir "0":
      | product      | qty | price | for  |
      | Tali Tambang | 1   | 1000  | stok |
    When I record purchase "PB 2" from "Toko Jaya" on "2026-12-02" with nota "inv-9" and ongkir "0":
      | product      | qty | price | for  |
      | Tali Tambang | 1   | 1000  | stok |
    Then the field "receiptNo" is refused with "Nomor nota ini sudah dicatat untuk vendor yang sama."
