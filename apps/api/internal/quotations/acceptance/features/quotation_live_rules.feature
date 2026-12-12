Feature: Draft editing rules
  A saved draft is edited by several users, one part each, under a two
  minute claim. Operational input never prices or unprices a line. The
  product discount is a list of steps spread over the offered lines to
  the sen. PPN and shipping PPN set the stored totals. Days run from 1
  to 365. Revisions never reuse a number, a draft moves only to an
  active client, numbers never skip, and every move carries the version
  the owner saw.

  Background:
    Given an authenticated user with id 1
    And the quotation domain is empty

  # Edit locks

  Scenario: A claim lasts two minutes and the holder renews it
    Given an existing draft quotation
    When the user claims the header
    Then the claim runs out about 2 minutes from now
    When the user claims the header
    Then the renewed claim runs out no earlier than the first

  Scenario: A held part is refused to another user until the claim runs out
    Given an existing draft quotation
    And a "operational" user claims the header
    When the user tries to claim part "header"
    Then the response status is 409
    And the problem code is "edit_locked"
    And the problem detail mentions "Sedang diubah oleh Quotation operational"
    When the "operational" user's claim runs out
    And the user tries to claim part "header"
    Then the response status is 200

  Scenario: Saving the header or a line needs one's own live claim
    Given an existing draft quotation
    When the user saves the header
    Then the response status is 409
    And the problem detail mentions "Waktu mengubah bagian ini sudah habis"
    When the user saves product line 1 without a check
    Then the response status is 409
    And the problem detail mentions "Waktu mengubah bagian ini sudah habis"
    When the user claims the header
    And the user's own claim runs out
    And the user saves the header
    Then the response status is 409
    And the problem code is "edit_locked"

  Scenario Outline: A whole save and leaving draft wait while another user holds a part
    Given an existing draft quotation
    And a "operational" user claims <part>
    When <action>
    Then the response status is 409
    And the problem code is "edit_locked"
    And the problem detail mentions "Quotation sedang diubah oleh Quotation operational"
    And the quotation status is still "draft"

    Examples:
      | part           | action                                                         |
      | the header     | the user saves the whole draft                                 |
      | product line 1 | the user saves the whole draft                                 |
      | the header     | the user sends the quotation                                   |
      | product line 1 | the user tries to transition the quotation to "cancelled" giving a reason |

  Scenario Outline: A part is the header or one of the draft's own product lines
    Given a draft quotation with shipping
    When the user tries to claim part "<part>"
    Then the response status is <code>

    Examples:
      | part       | code |
      | header     | 200  |
      | {line1}    | 200  |
      | footer     | 422  |
      | line:0     | 422  |
      |            | 422  |
      | {shipping} | 404  |
      | {other}    | 404  |

  Scenario: A sent quotation takes no claim
    Given an existing draft quotation
    And the user transitions the quotation through "sent"
    When the user tries to claim part "header"
    Then the response status is 409
    And the problem detail mentions "Hanya quotation berstatus Draf yang dapat diubah"

  # Operational input keeps prices

  Scenario: Operational input cannot delete a priced line
    Given the user creates a quotation with discount 0 percent and 2 product lines
    And the response contains a quotation id
    When a "operational_input" user deletes product line 2
    Then the response status is 403
    And the problem detail mentions "Minta kepala operasional untuk menghapusnya"
    And the quotation has 2 product lines

  Scenario: Operational input deletes a line no head priced
    Given a draft whose second line is unpriced and unchecked
    When a "operational_input" user deletes product line 2
    Then the response status is 204
    And the quotation has 1 product line

  Scenario: Operational input offering another product leaves the line for a head to price
    Given an existing draft quotation
    And a second catalog product linked to the vendor
    And a "operational_input" user claims product line 1
    When a "operational_input" user saves product line 1 offering the second product
    Then the response status is 204
    And product line 1 offers the second product at harga jual "0"

  Scenario: Operational input changing harga beli keeps the harga jual
    Given an existing draft quotation
    And a "operational_input" user claims product line 1
    When a "operational_input" user saves product line 1 with harga beli "6000"
    Then the response status is 204
    And product line 1 sells at "10000" and costs "6000"

  Scenario: Operational input cannot save a priced line as Tidak Ditawarkan
    Given an existing draft quotation
    And a "operational_input" user claims product line 1
    When a "operational_input" user saves product line 1 as Tidak Ditawarkan
    Then the response status is 403
    And the problem detail mentions "Minta kepala operasional untuk menandai Tidak Ditawarkan"
    And the first line is offered at harga jual "10000.00"

  # Discount steps

  Scenario Outline: Steps compound on the product gross
    When the user creates a quotation priced "<prices>" with discount steps "<steps>"
    Then the response status is 201
    And the total discount is "<total>"
    And the step amounts are "<amounts>"

    Examples:
      | prices      | steps                  | total    | amounts          |
      | 10000       | pct:5,pct:5            | 975.00   | 500.00,475.00    |
      | 10000,10000 | pct:5,pct:5            | 1950.00  | 1000.00,950.00   |
      | 10000       | nominal:1000,nominal:500 | 1500.00 | 1000.00,500.00  |
      | 10000       | pct:10,nominal:1000    | 2000.00  | 1000.00,1000.00  |
      | 10000       | nominal:1000,pct:10    | 1900.00  | 1000.00,900.00   |
      | 333,333,334 | pct:33.33              | 333.30   | none             |

  Scenario: One percent step stays percent mode
    When the user creates a quotation priced "10000" with discount steps "pct:2.5"
    Then the response status is 201
    And the discount percent is "2.5"
    And the step amounts are "none"
    And the total discount is "250.00"

  Scenario Outline: A discount holds one to ten valid steps
    When the user creates a quotation priced "10000" with <n> nominal discount steps of "<value>"
    Then the response status is <code>

    Examples:
      | n  | value | code |
      | 10 | 100   | 201  |
      | 11 | 100   | 422  |
      | 1  | 0     | 422  |
      | 1  | 1.005 | 422  |

  Scenario Outline: A step needs a known kind and a value in range
    When the user creates a quotation priced "10000" with discount steps "<steps>"
    Then the response status is 422
    And the problem names the field "<field>"
    And no quotation was stored

    Examples:
      | steps            | field                   |
      | pct:100.01       | discountSteps[0].value  |
      | pct:5,pct:0      | discountSteps[1].value  |
      | persen:5,pct:5   | discountSteps[0].kind   |

  Scenario Outline: The discount may reach the product gross but never pass it
    When the user creates a quotation priced "10000,10000" with discount steps "<steps>"
    Then the response status is <code>

    Examples:
      | steps                 | code |
      | nominal:20000         | 201  |
      | pct:100               | 201  |
      | nominal:20000.01      | 422  |
      | pct:100,nominal:0.01  | 422  |

  Scenario: Shipping is never part of the gross the discount may reach
    When the user creates a quotation priced "10000" with shipping 50000 and discount steps "nominal:10000.01"
    Then the response status is 422
    And the problem names the field "discountSteps"

  Scenario Outline: Shares add up to the sen and skip Tidak Ditawarkan lines
    When the user creates a quotation priced "<prices>" with discount steps "<steps>"
    Then the response status is 201
    And the line discounts are "<shares>" and add up to the total

    Examples:
      | prices              | steps        | shares                    |
      | 10000,20000,30000,- | nominal:100  | 16.67,33.33,50.00,0.00    |
      | 10000,10000         | nominal:0.01 | 0.01,0.00                 |
      | 10000,-,10000       | nominal:0.03 | 0.02,0.00,0.01            |
      | 3,3,3               | nominal:1    | 0.34,0.33,0.33            |

  Scenario: A line change that leaves the gross below the discount is refused
    When the user creates a quotation priced "10000,10000" with discount steps "nominal:15000"
    Then the response status is 201
    When the user marks product line 2 Tidak Ditawarkan
    Then the response status is 422
    And the problem names the field "discountSteps"
    When the user deletes product line 2
    Then the response status is 422
    And the problem names the field "discountSteps"
    When the user claims product line 2
    And the user saves product line 2 at harga jual "1000"
    Then the response status is 422
    And the problem names the field "discountSteps"
    And the quotation has 2 product lines
    And the discount steps are still "nominal:15000"
    And the total discount is "15000.00"

  # PPN

  Scenario Outline: PPN and shipping PPN set the stored totals
    When the user creates a quotation of one line at 10000 with shipping 50000, PPN <ppn> and shipping PPN <ship>
    Then the quotation stores DPP "<dpp>", PPN "<tax>" and grand total "<grand>"

    Examples:
      | ppn | ship | dpp      | tax     | grand    |
      | on  | on   | 55000.00 | 6600.00 | 66600.00 |
      | on  | off  | 9166.67  | 1100.00 | 61100.00 |
      | off | on   | 0        | 0       | 60000.00 |
      | off | off  | 0        | 0       | 60000.00 |

  # Day bounds

  Scenario Outline: Validity and shipping days run from 1 to 365
    When the user creates a quotation with <field> <days>
    Then the response status is <code>

    Examples:
      | field        | days | code |
      | validityDays | -1   | 422  |
      | validityDays | 0    | 422  |
      | validityDays | 1    | 201  |
      | validityDays | 365  | 201  |
      | validityDays | 366  | 422  |
      | shippingDays | 0    | 422  |
      | shippingDays | 1    | 201  |
      | shippingDays | 365  | 201  |
      | shippingDays | 366  | 422  |

  Scenario Outline: The stored day count is the one sent
    When the user creates a quotation with <field> <days>
    Then the response status is 201
    And the quotation stores <field> <days>

    Examples:
      | field        | days |
      | validityDays | 365  |
      | shippingDays | 1    |

  Scenario: The header save holds the same bound
    Given an existing draft quotation
    And the user claims the header
    When the user saves the header with validityDays 366
    Then the response status is 422
    And the problem names the field "validityDays"

  Scenario: A draft without a validity is saved but not sent
    Given a draft quotation without a validity
    When the user sends the quotation
    Then the response status is 422
    And the problem detail mentions "Isi masa berlaku sebelum quotation dikirim."
    When the user tries to transition the quotation to "cancelled" giving a reason
    Then the response status is 204

  # Revisions

  Scenario: Cancelling a revision draft returns the original to sent and never reuses its number
    Given an existing draft quotation
    And the user transitions the quotation through "sent"
    When the user revises the quotation
    Then the new revision is a draft numbered as the base with "Rev.1"
    When the user cancels the new revision giving a reason
    Then the response status is 204
    And the original quotation status is "sent"
    And the original quotation history ends moving to sent noting "Revisi dibatalkan"
    When the user revises the original quotation again
    Then the response status is 201
    And the new revision is a draft numbered as the base with "Rev.2"
    And the original quotation status is "revision"

  Scenario: A sent revision revises to the next number of the base
    Given an existing draft quotation
    And the user transitions the quotation through "sent"
    When the user revises the quotation
    And the user sends the new revision
    Then the response status is 204
    When the user revises the new revision
    Then the response status is 201
    And the new revision is a draft numbered as the base with "Rev.2"

  Scenario: A quotation under revision cannot be revised again
    Given an existing draft quotation
    And the user transitions the quotation through "sent,revise"
    When the user revises the quotation
    Then the response status is 422
    And the quotation status is still "revision"

  # Client change

  Scenario Outline: A draft moves only to an active client and its active narahubung
    Given an existing draft quotation
    And a sister company of the same holding
    And the user claims the header
    When the user moves the quotation to <target>
    Then the response status is 422
    And the problem names the field "<field>"
    And the quotation still names the first client

    Examples:
      | target                                         | field     |
      | an unknown client                              | clientId  |
      | an inactive client                             | clientId  |
      | the sister company with an inactive narahubung | contactId |

  # Numbers

  Scenario: A create the database refuses leaves no gap in the numbers
    Given an existing draft quotation
    And the user notes the quotation number
    When the user creates a quotation the database refuses
    Then the response status is 422
    And the next quotation number follows the noted one

  Scenario: A cancelled quotation keeps its number
    Given an existing draft quotation
    And the user notes the quotation number
    When the user transitions the quotation through "cancelled" giving a reason
    Then the next quotation number follows the noted one

  # If-Match

  Scenario Outline: Moves and the whole save carry the version the owner saw
    Given an existing draft quotation
    And the user transitions the quotation through "<setup>" giving a reason
    When the user <action> the quotation with If-Match "<header>"
    Then the response status is <code>
    And the quotation status is still "<status>"

    Examples:
      | setup | action  | header | code | status |
      | none  | sends   | none   | 400  | draft  |
      | none  | sends   | stale  | 409  | draft  |
      | none  | sends   | abc    | 400  | draft  |
      | none  | cancels | none   | 400  | draft  |
      | none  | cancels | stale  | 409  | draft  |
      | sent  | revises | none   | 400  | sent   |
      | sent  | revises | stale  | 409  | sent   |
      | none  | saves   | none   | 400  | draft  |
      | none  | saves   | stale  | 409  | draft  |
      | sent  | cancels | stale  | 409  | sent   |
