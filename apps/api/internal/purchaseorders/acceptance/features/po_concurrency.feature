Feature: Concurrent PO writers
  Several users may work on the same PO at once. The note number is issued under
  the PO row lock, so concurrent first downloads share a single number, and a
  save made against a version someone else already replaced is a 409.
  The delivery note's Address is the only place every addressed line
  names, compared without case or spacing, else the client's address.

  Background:
    Given an authenticated user with id 1
    And the commercial domain is empty

  Scenario: Concurrent first downloads share the same number
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When 5 users ask for the delivery note number at once
    Then the PO history notes the issued number once
    When the user reads the PO by quotation
    Then the delivery note number is unchanged

  Scenario: Editors of the same version, only the first wins
    Given an accepted quotation
    When 3 editors save the same version at once
    Then the problem code is "version_conflict"

  Scenario: Lines naming the same place in other spelling share the Address
    Given an accepted quotation with 2 lines going to "Dermaga Koja Utara" and "dermaga   KOJA utara"
    When the user lists PO items
    Then product line 1 starts with no note
    And product line 2 starts with no note

  Scenario: Lines going to different places each say where they go
    Given an accepted quotation with 2 lines going to "Gudang Cakung" and "Gudang Marunda"
    When the user lists PO items
    Then product line 1 starts with the note "Deliver to: Gudang Cakung"
    And product line 2 starts with the note "Deliver to: Gudang Marunda"

  Scenario: A double-submitted delivery creates a single invoice
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When 3 users move the PO to "DELIVERED" at once
    Then the PO has 1 live invoice of 1
    And the PO history moves to "DELIVERED" 1 time

  Scenario: A double-submitted cancel writes a single history row
    Given an accepted quotation
    And the PO has reached "UPLOADED"
    When 3 users move the PO to "CANCELLED" at once
    Then the PO history moves to "CANCELLED" 1 time

  Scenario: A double-submitted replacement issues a single invoice
    Given an accepted quotation
    And the PO has reached "DELIVERED"
    When the user cancels the PO's invoice
    And 3 users issue the replacement at once
    Then the PO has 1 live invoice of 2
    And the PO lines are locked
