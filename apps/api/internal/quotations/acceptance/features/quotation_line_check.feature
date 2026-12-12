Feature: Sudah Dicek on every product line
  A person confirms each product line before the quotation reaches the
  client. Sending waits for every product line, Tidak Ditawarkan
  included, after the incomplete lines. The toggle follows the offer
  toggle: draft only, the line free, the row version bumped.

  Background:
    Given an authenticated user with id 1
    And the quotation domain is empty

  Scenario: Sending counts every unchecked product line, Tidak Ditawarkan included
    Given a draft with a checked line, an unchecked line and an unchecked Tidak Ditawarkan line
    When the user sends the quotation
    Then the response status is 422
    And the problem detail mentions "2 produk belum dicek."
    And the quotation status is still "draft"
    When the user checks product line 2
    And the user checks product line 3
    And the user sends the quotation
    Then the response status is 204

  Scenario: Incomplete lines are refused before unchecked ones
    Given a draft whose second line is unpriced and unchecked
    When the user sends the quotation
    Then the response status is 422
    And the problem detail mentions "1 baris produk belum lengkap"
    And the problem detail does not mention "belum dicek"

  Scenario: Unchecking a line again holds the send back
    Given an existing draft quotation
    When the user unchecks product line 1
    Then the response status is 204
    And product line 1 is unchecked
    When the user sends the quotation
    Then the response status is 422
    And the problem detail mentions "1 produk belum dicek."

  Scenario: The shipping line is never a check
    Given a draft quotation with shipping
    When the user unchecks the shipping line
    Then the response status is 404
    And the shipping line is checked
    When the user sends the quotation
    Then the response status is 204

  Scenario: A line of another quotation is not found
    Given an existing draft quotation
    When the user unchecks the line of another draft through this quotation
    Then the response status is 404
    And the other draft's line is still checked

  Scenario: A line someone else holds waits until their claim runs out
    Given a draft with one unchecked line
    And a "operational" user claims product line 1
    When the user checks product line 1
    Then the response status is 409
    And the problem code is "edit_locked"
    And the problem detail mentions "Sedang diubah oleh Quotation operational"
    And product line 1 is unchecked
    When the "operational" user's claim runs out
    And the user checks product line 1
    Then the response status is 204
    And product line 1 is checked

  Scenario: The holder checks the line it holds
    Given a draft with one unchecked line
    And a "operational" user claims product line 1
    When a "operational" user checks product line 1
    Then the response status is 204
    And product line 1 is checked

  Scenario: A sent quotation's checks are fixed
    Given an existing draft quotation
    And the user transitions the quotation through "sent"
    When the user unchecks product line 1
    Then the response status is 409
    And the problem detail mentions "Hanya quotation berstatus Draf yang dapat diubah"
    And product line 1 is checked

  Scenario Outline: Every draft writer checks a line
    Given a draft with one unchecked line
    When a "<role>" user checks product line 1
    Then the response status is <code>
    And product line 1 is <state>

    Examples:
      | role              | code | state     |
      | superadmin        | 204  | checked   |
      | operational       | 204  | checked   |
      | operational_input | 204  | checked   |
      | finance           | 403  | unchecked |
      | finance_input     | 403  | unchecked |

  Scenario: A check bumps the row version, so a send at the version seen before is stale
    Given a draft with one unchecked line
    And the user notes the quotation version
    When the user checks product line 1
    And the user sends the quotation at the noted version
    Then the response status is 409
    And the problem code is "version_conflict"
    And the quotation status is still "draft"
    When the user sends the quotation
    Then the response status is 204

  Scenario Outline: Added lines start checked unless sent unchecked
    Given an existing draft quotation
    When a "<role>" user adds a line without a check and a line marked unchecked
    Then the response status is 201
    And product line 2 is checked
    And product line 3 is unchecked

    Examples:
      | role              |
      | superadmin        |
      | operational_input |

  Scenario: A line save keeps the flag it does not send
    Given a draft with one unchecked line
    And the user claims product line 1
    When the user saves product line 1 without a check
    Then the response status is 204
    And product line 1 is unchecked
    When the user saves product line 1 marked checked
    Then the response status is 204
    And product line 1 is checked

  Scenario: The whole draft save stores what each line sends
    Given an existing draft quotation
    When the user saves the whole draft with a line marked unchecked and a line without a check
    Then the response status is 200
    And product line 1 is unchecked
    And product line 2 is checked

  Scenario: Tidak Ditawarkan leaves the line waiting for its check
    Given a draft with two unchecked lines
    When the user marks product line 2 Tidak Ditawarkan
    Then the response status is 204
    And product line 2 is unchecked
    When the user checks product line 1
    And the user sends the quotation
    Then the response status is 422
    And the problem detail mentions "1 produk belum dicek."

  Scenario: Buat Revisi copies the checks and the revision waits for its own
    Given an existing draft quotation
    And the user transitions the quotation through "sent"
    When the user revises the quotation
    And the user works on the new revision
    Then every product line is checked
    When the user unchecks product line 1
    And the user sends the quotation
    Then the response status is 422
    And the problem detail mentions "1 produk belum dicek."
