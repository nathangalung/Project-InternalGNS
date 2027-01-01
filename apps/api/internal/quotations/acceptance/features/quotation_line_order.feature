Feature: Line order and internal note
  A forgotten item goes where the client's list has it, and a line moves
  to any number. The other lines shift, each keeps its own offer, and the
  shipping line stays last.

  Background:
    Given an authenticated user with id 1
    And the quotation domain is empty

  Scenario: Insert a forgotten item in the middle
    Given a draft with lines "A, B, C" and shipping
    When the user inserts "BARU" above line "B"
    Then the response status is 201
    And the lines read "A, BARU, B, C"

  Scenario: Move a line to another number
    Given a draft with lines "A, B, C, D" and shipping
    When the user moves line "D" to number 2
    Then the response status is 204
    And the lines read "A, D, B, C"

  Scenario: A number outside the list is refused
    Given a draft with lines "A, B" and shipping
    When the user moves line "A" to number 3
    Then the response status is 422
    And the field "position" is refused with "Nomor harus antara 1 dan 2."
    And the lines read "A, B"

  Scenario: Deleting a line closes the gap
    Given a draft with lines "A, B, C" and shipping
    When the user deletes line "B"
    Then the response status is 204
    And the lines read "A, C"

  Scenario: A sent quotation keeps its order
    Given a draft with lines "A, B" and shipping
    When the user sends the quotation
    And the user moves line "B" to number 1
    Then the response status is 409
    And the lines read "A, B"

  Scenario: Input role reorders too
    Given a draft with lines "A, B" and shipping
    When a "operational_input" user moves line "B" to number 1
    Then the response status is 204
    And the lines read "B, A"

  Scenario: The internal note has a limit
    When the user creates a quotation with an internal note of 501 characters
    Then the response status is 422
    And the field "items[0].internalNote" is refused with "Note Internal paling banyak 500 karakter."
