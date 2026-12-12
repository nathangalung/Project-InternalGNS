Feature: Editing a Kas Lain entry
  An edit replaces the entry and needs If-Match with the rowVersion the
  editor read. None is a 400, a stale one a 409 version_conflict.

  Background:
    Given the Kas Lain book is empty
    And I act as finance_input
    And I record a Keluar entry of "750000" on "2026-11-03" in "Listrik" noted "Tagihan PLN November"

  Scenario: An edit with the version read replaces the entry
    When I edit "amount" to "812500.50" with the version I saw
    Then the response status is 200
    And the entry stores "amount" as "812500.50"
    And the entry stores "rowVersion" as "1"

  Scenario: Repeating an edit on the version already used is stale
    When I edit "amount" to "800000" with If-Match "0"
    Then the response status is 200
    When I edit "amount" to "900000" with If-Match "0"
    Then the response status is 409
    And the problem code is "version_conflict"
    And the entry stores "amount" as "800000.00"

  Scenario Outline: A missing or unreadable If-Match is a 400
    When I edit "amount" to "1" with If-Match "<header>"
    Then the response status is 400
    And the entry stores "amount" as "750000.00"

    Examples:
      | header |
      | none   |
      | abc    |
      | W/\x220\x22 |
      | 1.0    |

  Scenario: A quoted If-Match is read as the version
    When I edit "category" to "Utilitas" with If-Match "quoted"
    Then the response status is 200
    And the entry stores "category" as "Utilitas"

  Scenario: An edit over someone else's change is refused and keeps theirs
    Given someone else edits "amount" to "760000"
    When I edit "amount" to "1" with the version I saw
    Then the response status is 409
    And the problem code is "version_conflict"
    And the entry stores "amount" as "760000.00"

  Scenario: An invalid edit is refused before the version and logs nothing
    When I edit "amount" to "0" with the version I saw
    Then the field "amount" is refused
    When I act as finance
    And I read the entry history
    Then the history actions are "create"

  Scenario: An edit trims text like a create
    When I edit "category" to "  Utilitas  " with the version I saw
    Then the response status is 200
    And the entry stores "category" as "Utilitas"

  Scenario: An edit keeps the author and logs the editor
    Given I act as finance
    When I edit "direction" to "in" with the version I saw
    Then the response status is 200
    And the entry was created by finance_input
    When I read the entry history
    Then history row 1 was written by finance_input
    And history row 2 was written by finance

  Scenario: An edit of a deleted entry is a 404
    Given I act as finance
    And I delete the entry
    When I edit "amount" to "1" with the version I saw
    Then the response status is 404

  Scenario: A second delete is a 404 and logs nothing more
    Given I act as finance
    When I delete the entry
    Then the response status is 204
    When I delete the entry
    Then the response status is 404
    When I read the entry history
    Then the history actions are "create, delete"

  Scenario: An entry that never existed is a 404 on read, edit and delete
    Given I act as finance
    And I pick an entry that does not exist
    When I read the entry
    Then the response status is 404
    When I edit "amount" to "1" with If-Match "0"
    Then the response status is 404
    When I delete the entry
    Then the response status is 404

  Scenario: Racing edits on one version leave exactly one winner
    When 4 edits race on the version I saw
    And I act as finance
    And I read the entry history
    Then the history actions are "create, update"

  Scenario: An edit racing a delete never resurrects the entry
    Given I act as finance
    When an edit and a delete race on the version I saw
    And I read the entry
    Then the response status is 404
    When I read the entry history
    Then the last history action is "delete"

  Scenario: An unchanged save still moves the version and logs the edit
    When I resave the entry unchanged with the version I saw
    Then the response status is 200
    And the entry stores "rowVersion" as "1"
    When I act as finance
    And I read the entry history
    Then the history actions are "create, update"
