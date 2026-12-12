Feature: Delivery note number and row notes at their edges
  The delivery note number follows the order the notes are downloaded,
  from ON_PROGRESS on, and never changes once issued. Each product row
  keeps one note of up to 500 characters, saved only while the PO is in
  work or delivered, and only for the PO's own product rows.

  Background:
    Given an authenticated user with id 1
    And the commercial domain is empty

  Scenario Outline: No number before work starts or after cancelling
    Given an accepted quotation
    And the PO has reached "<status>"
    When the user asks for the delivery note number
    Then the response status is 409
    And the problem detail mentions "Surat jalan tersedia setelah status PO Dalam Progres."
    When the user reads the PO by quotation
    Then the PO has no delivery note number

    Examples:
      | status    |
      | PENDING   |
      | UPLOADED  |
      | CANCELLED |

  Scenario: Asking twice issues one number and one history row
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user asks for the delivery note number
    Then the answer carries the issued delivery note number
    When the user asks for the delivery note number
    Then the answer carries the issued delivery note number
    And the PO history notes the issued number once
    When the user downloads the delivery note
    And the user reads the PO by quotation
    Then the delivery note number is unchanged

  Scenario: Delivering without a download issues the number the invoice bills under
    Given an accepted quotation
    And the PO has reached "DELIVERED"
    Then the invoice number follows the delivery note number

  Scenario: Numbers follow the download order, not the order the POs were made
    Given two POs in work
    Then the second PO's note downloaded first runs just before the first's

  Scenario: Any role that downloads the note issues its number
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    And a signed-in "operational_input" user
    When that user asks for the delivery note number
    Then the response status is 200
    And the answer carries a delivery note number

  Scenario Outline: A note holds at most 500 characters
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user saves a note of <length> "<char>" characters on product line 1
    Then the response status is 200
    And product line 1 has a saved note of <length> characters

    Examples:
      | length | char |
      | 500    | a    |
      | 500    | é    |

  Scenario: A note of 501 characters is refused on its row
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user saves a note of 501 "a" characters on product line 1
    Then the response status is 422
    And the field "notes[0].note" says "Catatan paling banyak 500 karakter."
    And product line 1 has no saved note

  Scenario: A blank note replaces the default with nothing
    Given an accepted quotation shipping to "Dermaga Koja Utara" with a second line going to "Gudang Cakung"
    And the PO has reached "ON_PROGRESS"
    When the user saves the note "   " on product line 2
    Then the response status is 200
    And product line 2 has an empty saved note

  Scenario: A note is trimmed before it is saved
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user saves the note "  Serahkan ke mualim  " on product line 1
    Then the response status is 200
    And product line 1 has the note "Serahkan ke mualim"

  Scenario: A row of another PO is refused
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user saves a note on a product line of another PO
    Then the response status is 422
    And the problem detail mentions "Baris ini bukan baris produk PO ini."

  Scenario: The shipping row takes no note
    Given an accepted quotation shipping to "Dermaga Koja Utara" with a second line going to "Gudang Cakung"
    And the PO has reached "ON_PROGRESS"
    When the user saves a note on the shipping line
    Then the response status is 422
    And the problem detail mentions "Baris ini bukan baris produk PO ini."

  Scenario: One row sent twice is refused
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user saves two notes on product line 1
    Then the response status is 422
    And the field "notes[1].lineId" says "Baris ini terkirim dua kali."

  Scenario: An empty list saves nothing
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user saves an empty note list
    Then the response status is 422
    And the field "notes" says "Isi catatan untuk minimal satu baris."

  Scenario Outline: Notes stay closed outside work and delivery
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    And the PO has reached "<status>"
    When the user saves the note "Serahkan ke mualim" on product line 1
    Then the PO is refused as locked with "Catatan surat jalan hanya bisa diubah saat PO Dalam Progres atau Dikirim."

    Examples:
      | status    |
      | CANCELLED |

  Scenario: Walking back to UPLOADED closes the notes
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user transitions the PO through "UPLOADED"
    And the user saves the note "Serahkan ke mualim" on product line 1
    Then the PO is refused as locked with "Catatan surat jalan hanya bisa diubah saat PO Dalam Progres atau Dikirim."

  Scenario: A delivered PO still takes notes for a reprint
    Given an accepted quotation
    And the PO has reached "DELIVERED"
    When the user saves the note "Diterima mualim" on product line 1
    Then the response status is 200
    And product line 1 has the note "Diterima mualim"

  Scenario: Ubah PO carries a note by its line id and drops it for a new line
    Given an accepted quotation
    And the PO has reached "ON_PROGRESS"
    When the user saves the note "Serahkan ke mualim" on product line 1
    And the user resends the stored lines
    Then the response status is 200
    And product line 1 has the note "Serahkan ke mualim"
    When the user resends the stored lines without their ids
    Then the response status is 200
    And product line 1 has no saved note
