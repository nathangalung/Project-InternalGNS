Feature: What a quotation went through reaches its PO

  Scenario: The client accepts Rev.1 after Rev.2 was withdrawn
    Given a sent order "Q" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    When "Q" is revised as "Rev.1"
    And "Rev.1" is sent
    And "Rev.1" is revised as "Rev.2"
    And quotation "Rev.2" is cancelled
    And "Rev.1" is accepted
    Then quotation "Q" is revision
    And "Rev.1" still needs 10 "Tali"

  Scenario: A line taken off the offer is never bought
    Given a draft order "Q" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
      | Cat    | goods | 5   | 20000 | 50000  | Jaya   |
    When "Cat" of "Q" is not offered
    And "Q" is sent
    And "Q" is accepted
    And nota "N" is ordered from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | Q     |
    Then "Q" needs nothing more

  Scenario: A draft moved to a sister company is billed to the sister
    Given a draft order "Q" from "Induk":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    When "Q" moves to client "Saudara"
    And "Q" is sent
    And "Q" is accepted
    And work starts on "Q"
    And "Q" is delivered
    Then the invoice of "Q" bills "Saudara"

  Scenario: A product renamed while the client decides keeps its old name on the PO
    Given a sent order "Q" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    When the item "Tali" is renamed "Tambang"
    And "Q" is accepted
    Then "Tali" of "Q" is still named "Tali"

  Scenario: Two quotations of one product share one delivery from the vendor
    Given a sent order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    And a sent order "B" from "Samudra":
      | barang | jenis | qty | beli  | jual  | vendor |
      | Tali   | goods | 4   | 60000 | 90000 | Jaya   |
    When "A" is accepted
    And "B" is accepted
    And nota "N" is ordered from "Jaya" with ongkir 160000:
      | barang | qty | harga | untuk |
      | Tali   | 10  | 50000 | A     |
      | Tali   | 6   | 50000 | B     |
    And nota "N" arrives
    Then the profit of "A" is Aktual 400000
    And the profit of "B" is Aktual 120000
    And stock holds 2 "Tali" worth 120000

  Scenario: The ongkir of a goods PO is billed by an order of its own
    Given an accepted order "A" from "Bahari" with ongkir 200000:
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    And an accepted order "Kirim" from "Bahari":
      | barang | jenis    | qty | beli   | jual   | vendor |
      | Truk   | delivery | 1   | 150000 | 200000 | Angkut |
    When nota "N" is ordered from "Angkut":
      | barang | qty | harga  | untuk |
      | Truk   | 1   | 120000 | Kirim |
    And nota "N" arrives
    And work starts on "A"
    And work starts on "Kirim"
    And "A" is delivered
    And "Kirim" is delivered
    Then the invoice of "A" totals 1110000 with 1110000 unpaid
    And the invoice of "Kirim" totals 222000 with 222000 unpaid
    And the profit of "Kirim" is Aktual 80000
