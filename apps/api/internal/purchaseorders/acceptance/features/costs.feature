Feature: Recorded costs survive a PO edit
  A PO line keeps what was bought or taken from stock for it. Ubah PO
  moves that cost to the line that keeps its id, and refuses an edit
  that would orphan it. A PO with recorded costs is not cancelled.

  Background:
    Given an authenticated user with id 1
    And the commercial domain is empty
    And an accepted PO with lines "Baut Ongkos" of 10 and "Mur Ongkos" of 5

  Scenario: A PO edit reorders lines and keeps purchases
    Given a received purchase of 10 for "Baut Ongkos"
    And 2 taken from stock for "Mur Ongkos"
    When the user sends the PO lines in the order "Mur Ongkos, Baut Ongkos"
    Then the response status is 200
    And "Baut Ongkos" is covered 10
    And "Mur Ongkos" is covered 2

  Scenario: Dropping a covered line is refused
    Given an ordered purchase of 4 for "Baut Ongkos"
    When the user sends the PO lines in the order "Mur Ongkos"
    Then the response status is 422
    And the problem detail mentions "Pindahkan ke stok atau batalkan pembeliannya dulu sebelum menghapus barisnya."
    And the PO still has 2 lines

  Scenario: Dropping an uncovered line is allowed
    Given a received purchase of 10 for "Baut Ongkos"
    When the user sends the PO lines in the order "Baut Ongkos"
    Then the response status is 200
    And "Baut Ongkos" is covered 10
    And the PO still has 1 lines

  Scenario: Changing a covered line's product is refused
    Given a received purchase of 10 for "Baut Ongkos"
    When the user changes the product of "Baut Ongkos" to that of "Mur Ongkos"
    Then the response status is 422
    And the field "items[0].offeredItemId" says "tidak bisa diganti"

  Scenario: Cutting qty under the covered qty is refused
    Given 3 taken from stock for "Mur Ongkos"
    When the user sets the qty of "Mur Ongkos" to 2
    Then the response status is 422
    And the field "items[1].qty" says "tidak boleh kurang dari yang sudah dibeli atau diambil dari stok (3 "

  Scenario: Cancelling a PO with purchases is refused
    Given an ordered purchase of 4 for "Baut Ongkos"
    When the user cancels the PO with reason "Klien batal"
    Then the response status is 409
    And the problem detail mentions "Pindahkan semuanya ke stok atau batalkan pembeliannya dulu, lalu batalkan PO."
    When the user reads the PO by quotation
    Then the PO status is "PENDING"
