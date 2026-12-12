Feature: PO status moves pair by pair
  Each PO status has its own moves, mirrored by fn_change_po_status.
  A move the table does not list is refused with the database's reason
  and leaves the PO where it was. Cancelling a PO whose delivery note
  number is issued belongs to the Super Admin alone.

  Background:
    Given an authenticated user with id 1
    And the commercial domain is empty

  Scenario Outline: A move outside the table leaves the PO as it was
    Given an accepted quotation
    And the PO has reached "<from>"
    When the user tries to transition the PO to "<to>"
    Then the response status is 422
    And the field "status" says "<message>"
    When the user reads the PO by quotation
    Then the PO status is "<from>"

    Examples:
      | from        | to          | message                                                      |
      | PENDING     | ON_PROGRESS | Perubahan status PO ini tidak diizinkan.                     |
      | UPLOADED    | DELIVERED   | Perubahan status PO ini tidak diizinkan.                     |
      | ON_PROGRESS | PENDING     | Perubahan status PO ini tidak diizinkan.                     |
      | DELIVERED   | UPLOADED    | PO yang sudah dikirim atau dibatalkan tidak dapat diubah statusnya. |
      | DELIVERED   | PENDING     | PO yang sudah dikirim atau dibatalkan tidak dapat diubah statusnya. |
      | CANCELLED   | PENDING     | PO yang sudah dikirim atau dibatalkan tidak dapat diubah statusnya. |
      | CANCELLED   | DELIVERED   | PO yang sudah dikirim atau dibatalkan tidak dapat diubah statusnya. |

  Scenario Outline: A status the PO does not know is refused
    Given an accepted quotation
    When the user tries to transition the PO to "<status>"
    Then the response status is 422
    And the field "status" says "Status PO tidak dikenal."

    Examples:
      | status      |
      | SHIPPED     |
      | on_progress |

  Scenario: A repeated move writes no second history row
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user transitions the PO through "ON_PROGRESS"
    Then every PO transition succeeds
    And the PO history moves to "ON_PROGRESS" 1 time
    And the PO history ends with "UPLOADED" to "ON_PROGRESS"

  Scenario: A cancelled PO cancelled again keeps its first reason
    Given an accepted quotation
    And the PO has reached "CANCELLED"
    When the user cancels the PO with reason "Alasan kedua"
    Then the response status is 204
    And the PO history moves to "CANCELLED" 1 time
    And the PO history ends with "PENDING" to "CANCELLED" noting "Dibatalkan untuk pengujian"

  Scenario: Operational cannot cancel once the delivery note number is issued
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    And the delivery note number is issued
    And a signed-in "operational" user
    When that user reads the PO
    Then the PO offers the transitions "DELIVERED,UPLOADED"
    When that user cancels the PO with reason "Klien batal"
    Then the response status is 403
    And the problem detail mentions "Hanya Super Admin yang dapat membatalkannya."
    When the user reads the PO by quotation
    Then the PO status is "ON_PROGRESS"

  Scenario: Walking back to UPLOADED does not free the cancel
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    And the delivery note number is issued
    When the user transitions the PO through "UPLOADED"
    Then every PO transition succeeds
    Given a signed-in "operational" user
    When that user reads the PO
    Then the PO offers the transitions "ON_PROGRESS"
    When that user cancels the PO with reason "Klien batal"
    Then the response status is 403

  Scenario: Operational still cancels work whose note was never downloaded
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    And a signed-in "operational" user
    When that user cancels the PO with reason "Klien batal"
    Then the response status is 204

  Scenario: The Super Admin cancels an issued note and its number is never reused
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    And the delivery note number is issued
    And a signed-in "superadmin" user
    When that user reads the PO
    Then the PO offers the transitions "DELIVERED,UPLOADED,CANCELLED"
    When that user cancels the PO with reason "Klien batal"
    Then the response status is 204
    When the user reads the PO by quotation
    Then the PO status is "CANCELLED"
    And the delivery note number is unchanged
    And another PO in work takes a new delivery note number

  Scenario Outline: Only the roles running POs move them
    Given an accepted quotation
    And the PO has reached "UPLOADED"
    And a signed-in "<role>" user
    When that user cancels the PO with reason "Dibatalkan klien"
    Then the response status is 403
    When the user reads the PO by quotation
    Then the PO status is "UPLOADED"

    Examples:
      | role              |
      | operational_input |
      | finance_input     |

  Scenario Outline: Roles that do not run POs are offered no move
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    And a signed-in "<role>" user
    When that user reads the PO
    Then the PO offers the transitions ""

    Examples:
      | role              |
      | operational_input |
      | finance           |
      | finance_input     |
