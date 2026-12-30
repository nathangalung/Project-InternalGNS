Feature: Work left halfway

  Scenario: The goods come after delivery and after the client paid
    Given a billed order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    When the client pays 1110000 for "A"
    And nota "N" is ordered from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 75000 | A     |
    Then the profit of "A" is Estimasi 400000
    When nota "N" arrives
    Then the profit of "A" is Aktual 250000

  Scenario: The vendor is retired while its goods are on the way
    Given a working order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    And an ordered nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When the vendor "Jaya" is deactivated
    And nota "N" arrives
    And 600000 is paid for nota "N"
    And "A" is delivered
    Then nota "N" owes 0

  Scenario: The vendor is retired before anything was bought
    Given a working order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    When the vendor "Jaya" is deactivated
    And nota "N" is ordered from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    Then it is refused because "nonaktif"
    When nota "N" is ordered from "Murah":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    Then "A" needs nothing more

  Scenario: The product is retired after the client ordered it
    Given an accepted order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    When the item "Tali" is deactivated
    And nota "N" is ordered from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    And nota "N" arrives
    And work starts on "A"
    And "A" is delivered
    Then the profit of "A" is Aktual 400000

  Scenario: The client is retired while the quotation waits
    Given a sent order "Q" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    When the client "Bahari" is deactivated
    And "Q" is accepted
    And work starts on "Q"
    Then PO "Q" is ON_PROGRESS

  Scenario: A bill stays cancelled with no Pengganti
    Given a billed order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    When the invoice of "A" is cancelled
    And the client pays 1110000 for "A"
    Then it is refused because "sudah dikirim dan belum lunas"
    When nota "N" is ordered from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    Then PO "A" is DELIVERED
    And cash moved by 0

  Scenario: A nota with a DP changes after its vendor was retired
    Given a working order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    And an ordered nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When 100000 is paid for nota "N"
    And the vendor "Jaya" is deactivated
    And nota "N" is changed to 9 "Tali" at 60000
    Then nota "N" owes 440000
