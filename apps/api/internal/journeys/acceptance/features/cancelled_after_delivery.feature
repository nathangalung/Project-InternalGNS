Feature: A delivered order that is called off, and a total that is a few rupiah out

  Background:
    Given a billed order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |

  Scenario: A paid order is called off, its goods are kept and the client is paid back
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When the invoice of "A" is marked paid
    And delivered PO "A" is cancelled
    Then PO "A" is CANCELLED
    And the invoice of "A" is cancelled now
    And stock holds 10 "Tali" worth 600000
    When 1110001 is returned to the client of "A"
    Then it is refused because "melebihi"
    When 1110000 is returned to the client of "A"
    Then cash moved by 0

  Scenario: The goods go back to a vendor who was already paid
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When 600000 is paid for nota "N"
    And delivered PO "A" is cancelled and "Tali" goes back to the vendor for 500000
    Then stock holds 0 "Tali" worth 0
    And nota "N" owes -500000
    When the vendor returns 500000 for nota "N"
    Then nota "N" owes 0
    And cash moved by -100000

  Scenario: A vendor who was not paid yet is owed only what was kept
    Given an arrived nota "N" from "Jaya" with ongkir 50000:
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
      | Cat    | 2   | 25000 | stok  |
    When delivered PO "A" is cancelled and "Tali" goes back to the vendor for 600000
    And 100000 is paid for nota "N"
    Then nota "N" owes 0

  Scenario: A return worth more than its nota is refused
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When delivered PO "A" is cancelled and "Tali" goes back to the vendor for 600001
    Then it is refused because "melebihi nilai notanya"
    And PO "A" is DELIVERED

  Scenario: Shelf goods, arrived goods and goods still on the way all come free
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 4   | 60000 | A     |
    When stok awal is 3 "Tali" at 50000
    And "A" takes 3 "Tali" from stock
    And nota "M" is ordered from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 3   | 70000 | A     |
    And delivered PO "A" is cancelled
    Then stock holds 7 "Tali" worth 390000
    When nota "M" arrives
    Then stock holds 10 "Tali" worth 600000

  Scenario: The next order is filled from the goods of the one called off
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    And a delivered order "B" from "Samudra":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 90000 | 120000 | Jaya   |
    When delivered PO "A" is cancelled
    And "B" takes 10 "Tali" from stock
    Then the profit of "B" is Aktual 600000

  Scenario: A corrected bill can no longer be replaced once its order is called off
    When the invoice of "A" is cancelled
    And delivered PO "A" is cancelled
    And a Pengganti is issued for "A"
    Then it is refused because "PO ini sudah dibatalkan"

  Scenario: The client rounds up and pays what its own sheet says
    When the total of the invoice of "A" is corrected to 1110001
    And the client pays 1110001 for "A"
    Then the invoice of "A" is paid now

  Scenario: The client already paid one rupiah less
    When the client pays 1109999 for "A"
    And the total of the invoice of "A" is corrected to 1109999
    Then the invoice of "A" is paid now
    When the newest payment of "A" is deleted
    Then the invoice of "A" totals 1109999 with 1109999 unpaid

  Scenario: Two corrections never add up past a thousand
    When the total of the invoice of "A" is corrected to 1110999
    And the total of the invoice of "A" is corrected to 1111000
    Then it is refused because "harus di bawah Rp1.000"
