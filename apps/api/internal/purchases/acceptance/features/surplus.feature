Feature: Surplus goes to stock
  Receiving caps each line at what its PO line still needs, in line
  order. The rest goes to stock at its landed cost. A service cannot
  go to stock.

  Background:
    Given vendor "Toko A" exists
    And vendor "Toko B" exists

  Scenario: Seller A arrives late and goes to stock
    Given a PO needs 50 "Tali Nilon" at harga beli "10000" and harga jual "15000"
    And I record purchase "PB A" from "Toko A" on "2026-12-01" with ongkir "20000":
      | product    | qty | price | for |
      | Tali Nilon | 50  | 10000 | PO  |
    And I record and receive purchase "PB B" from "Toko B" on "2026-12-03" with ongkir "0":
      | product    | qty | price | for |
      | Tali Nilon | 50  | 11000 | PO  |
    Then the PO line of "Tali Nilon" has 50 ordered and 50 received at cost "550000"
    And the PO of "Tali Nilon" is Aktual with profit "200000"
    And purchase "PB A" has its nota file
    When I receive purchase "PB A"
    Then the response status is 200
    And purchase "PB A" line 1 keeps 0 for the PO and 50 for stock
    And stock of "Tali Nilon" is 50 worth "520000"

  Scenario: Two lines for one PO line fill it in line order
    Given a PO needs 50 "Baut M10" at harga beli "1000" and harga jual "2000"
    When I record and receive purchase "PB 1" from "Toko A" on "2026-12-01" with ongkir "0":
      | product  | qty | price | for |
      | Baut M10 | 30  | 1000  | PO  |
      | Baut M10 | 30  | 1000  | PO  |
    Then purchase "PB 1" line 1 keeps 30 for the PO and 0 for stock
    And purchase "PB 1" line 2 keeps 20 for the PO and 10 for stock
    And stock of "Baut M10" is 10 worth "10000"

  Scenario: Service surplus is refused
    Given a PO needs 2 "Jasa Las" as a service at harga beli "3000" and harga jual "5000"
    When I record and receive purchase "PB 1" from "Toko A" on "2026-12-01" with ongkir "0":
      | product  | qty | price | for |
      | Jasa Las | 3   | 3000  | PO  |
    Then the field "lines[0].qty" is refused

  Scenario: A service never goes to stock on its own
    Given a PO needs 2 "Jasa Las" as a service at harga beli "3000" and harga jual "5000"
    When I record purchase "PB 1" from "Toko A" on "2026-12-01" with ongkir "0":
      | product  | qty | price | for  |
      | Jasa Las | 1   | 3000  | stok |
    Then the field "lines[0].poItemId" is refused with "Jasa dan Pengiriman tidak bisa masuk stok. Pilih baris PO-nya."
