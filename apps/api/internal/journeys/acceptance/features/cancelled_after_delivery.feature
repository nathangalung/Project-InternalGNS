Feature: A delivered order that is called off, and a total that is a few rupiah out

  Background:
    Given a billed order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |

  Scenario: A paid order is called off, its goods are kept and the client is paid back
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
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
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When 600000 is paid for purchase "N"
    And delivered PO "A" is cancelled and "Tali" goes back to the vendor for 500000
    Then stock holds 0 "Tali" worth 0
    And purchase "N" owes -500000
    When the vendor returns 500000 for purchase "N"
    Then purchase "N" owes 0
    And cash moved by -100000

  Scenario: A vendor who was not paid yet is owed only what was kept
    Given an arrived purchase "N" from "Jaya" with shipping 50000:
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
      | Cat  | 2   | 25000      | stock |
    When delivered PO "A" is cancelled and "Tali" goes back to the vendor for 600000
    And 100000 is paid for purchase "N"
    Then purchase "N" owes 0

  Scenario: A return worth more than its purchase is refused
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When delivered PO "A" is cancelled and "Tali" goes back to the vendor for 600001
    Then it is refused because "melebihi nilai notanya"
    And PO "A" is DELIVERED

  Scenario: Shelf goods, arrived goods and goods still on the way all come free
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 4   | 60000      | A     |
    When opening stock is 3 "Tali" at 50000
    And "A" takes 3 "Tali" from stock
    And purchase "M" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 3   | 70000      | A     |
    And delivered PO "A" is cancelled
    Then stock holds 7 "Tali" worth 390000
    When purchase "M" arrives
    Then stock holds 10 "Tali" worth 600000

  Scenario: The next order is filled from the goods of the order called off
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    And a delivered order "B" from "Samudra":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 90000 | 120000        | Jaya   |
    When delivered PO "A" is cancelled
    And "B" takes 10 "Tali" from stock
    Then the profit of "B" is actual 600000

  Scenario: A corrected bill can no longer be replaced once its order is called off
    When the invoice of "A" is cancelled
    And delivered PO "A" is cancelled
    And a replacement is issued for "A"
    Then it is refused because "PO ini sudah dibatalkan"

  Scenario: The client rounds up and pays what its own sheet says
    When the total of the invoice of "A" is corrected to 1110001
    And the client pays 1110001 for "A"
    Then the invoice of "A" is paid now

  Scenario: The client already paid 1 rupiah less
    When the client pays 1109999 for "A"
    And the total of the invoice of "A" is corrected to 1109999
    Then the invoice of "A" is paid now
    When the newest payment of "A" is deleted
    Then the invoice of "A" totals 1109999 with 1109999 unpaid

  Scenario: Corrections never add up past Rp1.000
    When the total of the invoice of "A" is corrected to 1110999
    And the total of the invoice of "A" is corrected to 1111000
    Then it is refused because "harus di bawah Rp1.000"

  Scenario: An order called off goes by the kinds it was billed with
    Given a delivered order "B" from "Samudra":
      | item   | kind    | qty | cost  | selling price | vendor |
      | Cat    | goods   | 10  | 60000 | 100000        | Jaya   |
      | Servis | service | 1   | 90000 | 120000        | Jaya   |
    And an arrived purchase "N" from "Jaya":
      | item   | qty | unit price | order |
      | Cat    | 4   | 60000      | B     |
      | Servis | 1   | 90000      | B     |
    When opening stock is 6 "Cat" at 50000
    And "B" takes 6 "Cat" from stock
    And item "Cat" becomes a service product
    And item "Servis" becomes a goods product
    And delivered PO "B" is cancelled
    Then PO "B" is CANCELLED
    And stock holds 10 "Cat" worth 540000
    And stock holds 0 "Servis" worth 0

  Scenario: Returned goods give back the PPN that was credited
    Given an arrived purchase "N" from "Jaya" with shipping 50000:
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
      | Cat  | 2   | 25000      | stock |
    When tax invoice "0400" of 77000 is set on purchase "N"
    And delivered PO "A" is cancelled and "Tali" goes back to the vendor for 666000
    Then the tax recap counts input PPN 77000 for "N"
    And purchase "N" owes 111000
    When return note "NR-1" of 77001 is set on purchase "N" for "A"
    Then it is refused because "paling banyak Rp77.000"
    When return note "NR-1" of 66000 is set on purchase "N" for "A"
    Then the tax recap counts input PPN 11000 for "N"
    When the tax invoice of purchase "N" is cleared
    Then it is refused because "sudah punya nota retur"
    And the tax recap counts input PPN 11000 for "N"
