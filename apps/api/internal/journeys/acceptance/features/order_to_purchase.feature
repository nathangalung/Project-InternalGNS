Feature: A PO that changes while its goods are being bought

  Background:
    Given a working order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |

  Scenario: The PO walks back while the nota is on its way
    Given an ordered nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When "A" goes back to PO Diunggah
    And nota "N" arrives
    And work starts on "A"
    Then "Tali" of "A" has 10 arrived, 0 from stock, 0 on the way and 0 open

  Scenario: The client orders fewer after the nota left
    Given an ordered nota "N" from "Jaya" with ongkir 100000:
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When nota "N" is on its way
    And Ubah PO "A" sets the qty of "Tali" to 6
    And nota "N" arrives
    Then "Tali" of "A" has 6 arrived, 0 from stock, 0 on the way and 0 open
    And stock holds 4 "Tali" worth 280000
    And the profit of "A" is Aktual 180000

  Scenario: The client orders more after everything arrived
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When Ubah PO "A" sets the qty of "Tali" to 15
    Then "A" still needs 5 "Tali"
    And the profit of "A" is Estimasi 600000

  Scenario: Harga jual drops after the goods were bought
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When Ubah PO "A" sets the harga jual of "Tali" to 55000
    And "A" is delivered
    Then the profit of "A" is Aktual -50000
    And the invoice of "A" totals 610500 with 610500 unpaid

  Scenario: A new harga beli on the PO never rewrites what was paid
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 45000 | A     |
    When Ubah PO "A" sets the harga beli of "Tali" to 70000
    Then the profit of "A" is Aktual 550000

  Scenario: A product added late is bought from another vendor
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When Ubah PO "A" adds 2 "Cat" at 80000 from "Warna"
    And nota "N2" is ordered from "Warna":
      | barang | qty | harga | untuk |
      | Cat    | 2   | 50000 | A     |
    And "A" is delivered
    And nota "N2" arrives
    Then the profit of "A" is Aktual 460000
    And the invoice of "A" totals 1287600 with 1287600 unpaid

  Scenario: The bought product is dropped once its goods are in stock
    Given a working order "B" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
      | Cat    | goods | 5   | 20000 | 50000  | Jaya   |
    And an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Cat    | 5   | 20000 | B     |
    When Ubah PO "B" drops "Cat"
    Then it is refused because "Pindahkan ke stok"
    When 5 "Cat" of nota "N" move to stock
    And Ubah PO "B" drops "Cat"
    Then stock holds 5 "Cat" worth 100000
    And "B" still needs 10 "Tali"

  Scenario: A cancelled order's goods, still on the way, end up at another client
    Given an ordered nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When PO "A" is cancelled
    Then it is refused because "Pindahkan semuanya ke stok"
    When 10 "Tali" of nota "N" move to stock
    And PO "A" is cancelled
    And nota "N" arrives
    Then stock holds 10 "Tali" worth 600000
    Given a working order "B" from "Samudra":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 8   | 60000 | 120000 | Jaya   |
    When "B" takes 8 "Tali" from stock
    Then the profit of "B" is Aktual 480000
    And stock holds 2 "Tali" worth 120000

  Scenario: The PO changes company after its goods were bought
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When "A" moves to client "Saudara"
    And "A" is delivered
    Then the invoice of "A" bills "Saudara"
    And the profit of "A" is Aktual 400000

  Scenario: One nota for two POs is taken back whole
    Given a working order "B" from "Samudra":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 5   | 60000 | 100000 | Jaya   |
    And an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
      | Tali   | 5   | 60000 | B     |
      | Tali   | 3   | 60000 | stok  |
    When "A" is delivered
    And nota "N" is cancelled
    Then "Tali" of "A" has 0 arrived, 0 from stock, 0 on the way and 10 open
    And "Tali" of "B" has 0 arrived, 0 from stock, 0 on the way and 5 open
    And stock holds 0 "Tali" worth 0
    And the profit of "A" is Estimasi 400000

  Scenario: Half is bought, half is taken, and only the bought half is cancelled
    When stok awal is 4 "Tali" at 50000
    And "A" takes 4 "Tali" from stock
    And nota "N" is ordered from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 6   | 70000 | A     |
    And nota "N" is cancelled
    Then "A" still needs 6 "Tali"
    And "Tali" of "A" has 0 arrived, 4 from stock, 0 on the way and 6 open

  Scenario: A cancelled nota no longer holds its line
    Given an ordered nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When nota "N" is cancelled
    And Ubah PO "A" adds 3 "Cat" at 80000 from "Warna"
    And Ubah PO "A" drops "Tali"
    Then "A" still needs 3 "Cat"
    And nota "N" reads Dibatalkan
