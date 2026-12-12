Feature: Quotation rules across parts and versions
  Each part of a draft is held by one user and every write respects it.
  A repeated move changes nothing. Buat Revisi copies the discount, PPN
  and checks as stored and drops a retired unit. Accepting needs an
  offered line. The contact of an accepted quotation stays with the heads.

  Background:
    Given an authenticated user with id 1
    And the quotation domain is empty

  # Held parts

  Scenario Outline: A line another user holds refuses every other writer
    Given the user creates a quotation with discount 0 percent and 2 product lines
    And the response contains a quotation id
    And a "operational" user claims product line 2
    When <action>
    Then the response status is 409
    And the problem code is "edit_locked"
    And the quotation has 2 product lines

    Examples:
      | action                                          |
      | the user deletes product line 2                 |
      | the user marks product line 2 Tidak Ditawarkan  |
      | the user unchecks product line 2                |
      | the user saves product line 2 without a check   |

  Scenario: A claim on one line leaves the other lines free
    Given the user creates a quotation with discount 0 percent and 2 product lines
    And the response contains a quotation id
    And a "operational" user claims product line 2
    When the user unchecks product line 1
    Then the response status is 204
    When the user adds a line
    Then the response status is 201
    And the quotation has 3 product lines

  Scenario Outline: The header another user holds refuses the contact and client
    Given an existing draft quotation
    And a sister company of the same holding
    And a "operational" user claims the header
    When <action>
    Then the response status is 409
    And the problem code is "edit_locked"
    And the quotation still names the first client

    Examples:
      | action                                                               |
      | the user changes the contact to another contact of the same client   |
      | the user moves the quotation to the sister company with its narahubung |

  Scenario: Freeing a claim frees only one's own
    Given an existing draft quotation
    And a "operational" user claims the header
    When the user frees the "operational" user's claim on the header
    Then the response status is 204
    When the user tries to claim part "header"
    Then the response status is 409
    And the problem code is "edit_locked"

  Scenario: Opening and leaving a line leaves the owner's version current
    Given an existing draft quotation
    And the user notes the quotation version
    And a "operational" user claims product line 1
    And a "operational" user frees its claim on product line 1
    When the user sends the quotation at the noted version
    Then the response status is 204

  Scenario: Leaving draft ends the sender's own claims
    Given an existing draft quotation
    And the user claims the header
    And the user claims product line 1
    When the user sends the quotation
    Then the response status is 204
    And the quotation lists no claims

  Scenario Outline: A line write reaches only this draft's product lines
    Given a draft quotation with shipping
    When <action>
    Then the response status is 404

    Examples:
      | action                                                 |
      | the user saves the line of another draft through this quotation |
      | the user saves the shipping line as a product line     |

  Scenario Outline: Lines join only a draft and only with a quantity
    Given an existing draft quotation
    And the user transitions the quotation through "<setup>" giving a reason
    When <action>
    Then the response status is <code>

    Examples:
      | setup | action                             | code |
      | none  | the user adds a line with quantity 0 | 422 |
      | sent  | the user adds a line                 | 409 |
      | none  | the user deletes product line 1      | 422 |

  # Repeats

  Scenario Outline: A repeated move changes nothing
    Given an existing draft quotation
    And the user transitions the quotation through "<path>" giving a reason
    When the user transitions the quotation through "<repeat>" giving a reason
    Then every transition succeeds
    And the quotation history holds 1 move to "<repeat>"

    Examples:
      | path      | repeat    |
      | sent      | sent      |
      | cancelled | cancelled |

  Scenario: A second send at the version seen before the first is stale
    Given an existing draft quotation
    And the user notes the quotation version
    When the user sends the quotation at the noted version
    Then the response status is 204
    When the user sends the quotation at the noted version
    Then the response status is 409
    And the problem code is "version_conflict"
    And the quotation history holds 1 move to "sent"

  # Buat Revisi copies

  Scenario: A revision keeps the discount steps as stored
    When the user creates a quotation priced "10000" with discount steps "pct:5,pct:5"
    And the user transitions the quotation through "sent"
    And the user revises the quotation
    And the user works on the new revision
    Then the total discount is "975.00"
    And the step amounts are "500.00,475.00"

  Scenario Outline: A revision keeps the PPN choices
    When the user creates a quotation of one line at 10000 with shipping 50000, PPN <ppn> and shipping PPN <ship>
    And the user transitions the quotation through "sent"
    And the user revises the quotation
    And the user works on the new revision
    Then the quotation stores DPP "<dpp>", PPN "<tax>" and grand total "<grand>"

    Examples:
      | ppn | ship | dpp     | tax     | grand    |
      | on  | off  | 9166.67 | 1100.00 | 61100.00 |
      | off | on   | 0       | 0       | 60000.00 |

  Scenario: A revision asks again for a retired unit
    Given a sent quotation whose line carries the retired unit OTH
    When the user revises the quotation
    And the user works on the new revision
    Then product line 1 has no unit
    And the original quotation's line still carries OTH
    And sending is refused for 1 incomplete lines

  # Discount edits

  Scenario: The whole draft save without steps returns to percent mode
    When the user creates a quotation priced "10000" with discount steps "pct:5,pct:5"
    And the user saves the whole draft
    Then the response status is 200
    And the step amounts are "none"
    And the total discount is "0"

  Scenario: The header save refuses steps above the product gross
    Given an existing draft quotation
    And the user claims the header
    When the user saves the header with discount steps "nominal:5000,pct:100,nominal:1"
    Then the response status is 422
    And the problem names the field "discountSteps"
    And the total discount is "0"

  Scenario: Operational input's header save keeps the stored discount steps
    When the user creates a quotation priced "10000" with discount steps "pct:5,pct:5"
    And a "operational_input" user claims the header
    And a "operational_input" user saves the header with another discount
    Then the response status is 204
    And the discount steps are still "pct:5,pct:5"
    And the total discount is "975.00"

  # Acceptance and contacts

  Scenario: Accepting needs at least one offered line
    Given a sent quotation offering only a Tidak Ditawarkan line
    When the user tries to transition the quotation to "accepted"
    Then the response status is 422
    And the problem detail mentions "Tidak ada produk yang ditawarkan"
    And the quotation status is still "sent"

  Scenario Outline: The contact of an accepted quotation stays with the heads
    Given an existing draft quotation
    And the user transitions the quotation through "sent,accepted"
    When a "<role>" user changes the contact to another contact of the same client
    Then the response status is <code>

    Examples:
      | role              | code |
      | superadmin        | 204  |
      | operational       | 204  |
      | operational_input | 403  |
      | finance           | 403  |

  Scenario Outline: The contact stays fixed between draft and acceptance
    Given an existing draft quotation
    And the user transitions the quotation through "<setup>" giving a reason
    When the user changes the contact to another contact of the same client
    Then the response status is 422
    And the problem detail mentions "hanya dapat diganti saat quotation berstatus Draf atau Disetujui"

    Examples:
      | setup         |
      | sent,revise   |
      | sent,rejected |
      | cancelled     |

  Scenario: An accepted quotation is never revised
    Given an existing draft quotation
    And the user transitions the quotation through "sent,accepted"
    When the user revises the quotation
    Then the response status is 422
    And the quotation status is still "accepted"

  # Export and percent input

  Scenario Outline: The list export carries the stored breakdown
    When the user creates a quotation of one line at 10000 with shipping 50000, PPN <ppn> and shipping PPN <ship>
    Then the quotation export row reads "<row>"

    Examples:
      | ppn | ship | row                                                     |
      | on  | on   | 10000\|0\|50000\|60000\|12%\|6600\|66600                |
      | on  | off  | 10000\|0\|50000\|60000\|12% (Ongkir Tanpa PPN)\|1100\|61100 |
      | off | on   | 10000\|0\|50000\|60000\|Tanpa PPN\|0\|60000             |

  Scenario: The list export carries a stepped discount
    When the user creates a quotation priced "10000" with shipping 50000 and discount steps "pct:5,pct:5"
    Then the response status is 201
    And the response contains a quotation id
    And the quotation export row reads "10000|975|50000|59025|12%|6492.75|65517.75"

  # Bug: lenient discountPct parsing.
  Scenario Outline: A discount percent holds two decimals at most, as one percent step does
    When the user creates a quotation with discount percent "<pct>"
    Then the response status is 422
    And the problem names the field "discountPct"
    And no quotation was stored

    Examples:
      | pct   |
      | 5.555 |
      | 1e1   |

  # Every writer rounds per line

  Scenario: Create rounds DPP and PPN per line after the discount shares
    When the user creates a quotation priced "10000,10000" with discount steps "nominal:1"
    Then the response status is 201
    And the quotation stores DPP "18332.42", PPN "2199.90" and grand total "22198.90"

  Scenario: Create in percent mode rounds DPP per line
    When the user creates a quotation with discount 5 percent and 2 product lines
    Then the response contains a quotation id
    And the quotation stores DPP "17416.66", PPN "2090.00" and grand total "21090.00"

  Scenario Outline: The whole save stores what create stores
    When the user creates a quotation priced "10000" with discount steps "pct:1"
    And the user saves the whole draft priced "10000,10000" with discount steps "<steps>"
    Then the response status is 200
    And the quotation stores DPP "<dpp>", PPN "<tax>" and grand total "<grand>"

    Examples:
      | steps     | dpp      | tax     | grand    |
      | nominal:1 | 18332.42 | 2199.90 | 22198.90 |
      | pct:5     | 17416.66 | 2090.00 | 21090.00 |

  Scenario: The header save stores what create stores
    Given the user creates a quotation with discount 0 percent and 2 product lines
    And the response contains a quotation id
    And the user claims the header
    When the user saves the header with discount steps "nominal:1"
    Then the response status is 204
    And the quotation stores DPP "18332.42", PPN "2199.90" and grand total "22198.90"

  Scenario: A line save stores what create stores
    When the user creates a quotation priced "10000,5000" with discount steps "nominal:1"
    And the user claims product line 2
    And the user saves product line 2 at harga jual "10000"
    Then the response status is 204
    And the quotation stores DPP "18332.42", PPN "2199.90" and grand total "22198.90"

  Scenario: The whole save keeps untaxed shipping when it does not say
    When the user creates a quotation of one line at 10000 with shipping 50000, PPN on and shipping PPN off
    And the user saves the whole draft resending the shipping
    Then the response status is 200
    And the quotation stores DPP "9166.67", PPN "1100.00" and grand total "61100.00"

  Scenario: The header save keeps untaxed shipping when it does not say
    When the user creates a quotation of one line at 10000 with shipping 50000, PPN on and shipping PPN off
    And the user claims the header
    And the user saves the header resending the shipping
    Then the response status is 204
    And the quotation stores DPP "9166.67", PPN "1100.00" and grand total "61100.00"

  # The PDF date

  Scenario: A cancelled revision leaves the original dated at its send
    Given an existing draft quotation
    And the user transitions the quotation through "sent"
    And the quotation was sent on "2026-11-02 10:00" WIB
    When the user revises the quotation
    And the user cancels the new revision giving a reason
    Then the response status is 204
    And the original quotation status is "sent"
    When the user downloads the quotation PDF
    Then the PDF prints "Jakarta, 2 November 2026"
    And the PDF prints "VALIDITY : 30 days"

  Scenario: A sent quotation prints the day it was sent
    Given an existing draft quotation
    And the user transitions the quotation through "sent"
    And the quotation was sent on "2026-11-02 23:30" WIB
    When the user downloads the quotation PDF
    Then the PDF prints "Jakarta, 2 November 2026"

  # Revision chains

  Scenario: Cancelling the second revision returns the first revision and the number moves on
    Given an existing draft quotation
    And the user notes the base quotation
    And the user transitions the quotation through "sent"
    When the user revises the quotation
    And the user sends the new revision
    And the user revises the new revision
    Then the new revision is a draft numbered as the base with "Rev.2"
    When the user cancels the new revision giving a reason
    Then the response status is 204
    And the original quotation status is "sent"
    And the base quotation status is "revision"
    When the user revises the original quotation again
    Then the response status is 201
    And the new revision is a draft numbered as the base with "Rev.3"

  Scenario: Cancelling a revision draft leaves a rejected original rejected
    Given an existing draft quotation
    And the user transitions the quotation through "sent"
    When the user revises the quotation
    And the user moves the original quotation to "rejected" giving a reason
    Then the response status is 204
    When the user cancels the new revision giving a reason
    Then the response status is 204
    And the original quotation status is "rejected"

  Scenario: Accepting twice makes one purchase order
    Given an existing draft quotation
    And the user transitions the quotation through "sent,accepted"
    When the user transitions the quotation through "accepted"
    Then every transition succeeds
    And the quotation history holds 1 move to "accepted"
    And the quotation has 1 purchase order
