Feature: Catalog products
  An IMPA code belongs to a single active product. A rename reaches only the
  catalog and the drafts that read it. A retired unit is never picked
  again, and a product keeps at most 8 photos.

  Background:
    Given an authenticated user with id 1

  Scenario Outline: Every typed form of a code is stored as 6 digits
    When the user creates "Kunci Inggris {T}" with IMPA code "<typed>"
    Then the response status is 201
    And "Kunci Inggris {T}" holds IMPA code "{C1}"

    Examples:
      | typed        |
      | IMPA {C1}    |
      | (IMPA {C1})  |
      | ({C1})       |
      | IMPA: {C1}   |
      | {C1/spaced}  |
      |  {C1}        |

  Scenario: A taken code names its holder
    Given the catalog holds "Tali Tambat Nilon {T}" with IMPA code "{C1}"
    When the user creates "Tali Tambat Polyester {T}" with IMPA code "IMPA {C1}"
    Then the response status is 422
    And the problem field "impaCode" says "Kode IMPA ini sudah dipakai produk aktif lain."
    And the problem code is "impa_taken"
    And the problem names "Tali Tambat Nilon {T}" as the code holder

  Scenario: Changing a product to a taken code names the holder, never itself
    Given the catalog holds "Tali Tambat Nilon {T}" with IMPA code "{C1}"
    And the catalog holds "Tali Tambat Polyester {T}" with IMPA code "{C2}"
    When the user changes "Tali Tambat Polyester {T}" to IMPA code "{C1}"
    Then the response status is 422
    And the problem code is "impa_taken"
    And the problem names "Tali Tambat Nilon {T}" as the code holder
    And "Tali Tambat Polyester {T}" holds IMPA code "{C2}"

  Scenario: Saving the holder with its own code is no conflict
    Given the catalog holds "Tali Tambat Nilon {T}" with IMPA code "{C1}"
    When the user saves "Tali Tambat Nilon {T}" unchanged
    Then the response status is 200
    And "Tali Tambat Nilon {T}" holds IMPA code "{C1}"

  Scenario: A deactivated holder frees its code, and taking it back is refused
    Given the catalog holds "Tali Tambat Nilon {T}" with IMPA code "{C1}"
    When the user deactivates "Tali Tambat Nilon {T}"
    Then the response status is 200
    When the user creates "Tali Tambat Baru {T}" with IMPA code "{C1}"
    Then the response status is 201
    When the user reactivates "Tali Tambat Nilon {T}"
    Then the response status is 422
    And the problem code is "impa_taken"
    And the problem names "Tali Tambat Baru {T}" as the code holder

  Scenario: A code marked in the name moves into the empty field
    When the user creates "Sarung Tangan Las {T} IMPA {C1}"
    Then the response status is 201
    And "Sarung Tangan Las {T} IMPA {C1}" holds IMPA code "{C1}"
    And "Sarung Tangan Las {T} IMPA {C1}" is stored as "Sarung Tangan Las {T}"

  Scenario: A marked code another product holds stays in the name
    Given the catalog holds "Kacamata Las {T}" with IMPA code "{C1}"
    When the user creates "Sarung Tangan Las {T} IMPA {C1}"
    Then the response status is 201
    And "Sarung Tangan Las {T} IMPA {C1}" holds no IMPA code
    And "Sarung Tangan Las {T} IMPA {C1}" is stored as "Sarung Tangan Las {T} IMPA {C1}"

  Scenario: A name typed over several lines is stored on a single line
    When the user creates "Kain Majun\n  Putih   {T}"
    Then the response status is 201
    And "Kain Majun\n  Putih   {T}" is stored as "Kain Majun Putih {T}"

  Scenario Outline: A product name holds at most 500 characters
    When the user creates a product named <n> times "Q"
    Then the response status is <status>

    Examples:
      | n   | status |
      | 500 | 201    |
      | 501 | 422    |

  Scenario: A rename reaches the catalog and the draft, never the sent quotation
    Given the catalog holds "Lampu Navigasi {T}" with IMPA code "{C1}"
    And "Lampu Navigasi {T}" was offered on a sent quotation and on a draft
    When the user renames "Lampu Navigasi {T}" to "Lampu Navigasi LED {T}"
    Then the response status is 200
    And "Lampu Navigasi {T}" is stored as "Lampu Navigasi LED {T}"
    And "Lampu Navigasi {T}" holds IMPA code "{C1}"
    And the sent quotation offers "Lampu Navigasi {T}"
    And the draft quotation offers "Lampu Navigasi LED {T}"

  Scenario: A rename folds its lines and drops the product's own code
    Given the catalog holds "Lampu Navigasi {T}" with IMPA code "{C1}"
    When the user renames "Lampu Navigasi {T}" to "Lampu\n Navigasi   Merah {T} IMPA {C1}"
    Then the response status is 200
    And "Lampu Navigasi {T}" is stored as "Lampu Navigasi Merah {T}"
    And "Lampu Navigasi {T}" holds IMPA code "{C1}"

  Scenario Outline: A rename to a blank name is refused and keeps the name
    Given the catalog holds "Lampu Navigasi {T}"
    When the user renames "Lampu Navigasi {T}" to "<blank>"
    Then the response status is 422
    And the problem field "name" says "Nama produk wajib diisi."
    And "Lampu Navigasi {T}" is stored as "Lampu Navigasi {T}"

    Examples:
      | blank   |
      |         |
      | \n      |

  Scenario: A rename of a missing product is not found
    When the user sends POST "/items/999999999/rename" with a new name
    Then the response status is 404

  Scenario: The retired unit is refused as a new default
    When the user creates "Kabel Ties {T}" with default unit OTH
    Then the response status is 422
    And the problem field "defaultUnitId" says "Satuan OTH sudah tidak dipakai. Pilih satuan lain."

  Scenario: A product keeps the retired unit it already had
    Given the catalog holds "Kabel Ties {T}"
    And "Kabel Ties {T}" was stored with default unit OTH before it retired
    When the user saves "Kabel Ties {T}" unchanged
    Then the response status is 200

  Scenario: A product that left the retired unit cannot pick it again
    Given the catalog holds "Kabel Ties {T}"
    And "Kabel Ties {T}" was stored with default unit OTH before it retired
    When the user sets the default unit of "Kabel Ties {T}" to PCS
    Then the response status is 200
    When the user sets the default unit of "Kabel Ties {T}" to OTH
    Then the response status is 422
    And the problem field "defaultUnitId" says "Satuan OTH sudah tidak dipakai. Pilih satuan lain."

  Scenario Outline: An active unit is a valid default
    When the user creates "Kabel Ties {T}" with default unit <unit>
    Then the response status is 201

    Examples:
      | unit |
      | PCS  |
      | CAN  |
      | VOL  |
      | STRP |

  Scenario: A product keeps 8 photos and refuses the ninth
    Given the catalog holds "Pelampung Cincin {T}"
    When the user attaches 8 photos to "Pelampung Cincin {T}"
    And the user attaches photo "foto9" to "Pelampung Cincin {T}"
    Then the response status is 422
    And the problem detail is "Maksimal 8 foto per produk."
    And "Pelampung Cincin {T}" keeps 8 photos
    And the cover of "Pelampung Cincin {T}" is photo "foto1"

  Scenario: Attaching a photo it already holds at the limit changes nothing
    Given the catalog holds "Pelampung Cincin {T}"
    When the user attaches 8 photos to "Pelampung Cincin {T}"
    And the user attaches photo "foto3" to "Pelampung Cincin {T}"
    Then the response status is 204
    And "Pelampung Cincin {T}" keeps 8 photos

  Scenario: A removed cover passes to the oldest photo and frees a place
    Given the catalog holds "Pelampung Cincin {T}"
    When the user attaches 8 photos to "Pelampung Cincin {T}"
    And the user removes photo "foto1" from "Pelampung Cincin {T}"
    Then the response status is 204
    And the cover of "Pelampung Cincin {T}" is photo "foto2"
    When the user attaches photo "foto9" to "Pelampung Cincin {T}"
    Then the response status is 204
    And "Pelampung Cincin {T}" keeps 8 photos

  Scenario: A photo with no upload behind it is refused
    Given the catalog holds "Pelampung Cincin {T}"
    When the user attaches photo "hilang" to "Pelampung Cincin {T}"
    Then the response status is 422
    And "Pelampung Cincin {T}" keeps 0 photos
