Feature: Unit master
  Quotation lines, the catalog and Coretax exports share a single unit list,
  and every unit carries the Coretax code the e-faktur needs.

  Scenario: The unit list is complete, ordered and Coretax ready
    When the user lists units
    Then the response status is 200
    And the total count header equals the number of units
    And the units are ordered by id
    And every unit has a name and a Coretax code
    And unit "KG" is "Kilogram" with Coretax code "UM.0003"
    And unit "PCS" is listed

  Scenario: Units carry the other ways people write them
    When the user lists units
    Then unit "TIN" is "Tin" with Coretax code "UM.0033"
    And unit "PAIL" is "Pail" with Coretax code "UM.0033"
    And unit "DRUM" is "Drum" with Coretax code "UM.0033"
    And unit "PCS" is also written "PIECES"
    And unit "TIN" is also written "TINS"
    And unit "CAN" is "Can" with Coretax code "UM.0033"
    And unit "CAN" is also written "CANS"
    And unit "SHT" is also written "SHEET"
    And unit "PKT" is also written "PACK"
    And unit "PACK" is not listed
    And no alias equals a unit code

  Scenario: A retired unit stays listed for what was filed with it
    When the user lists units
    Then unit "OTH" is listed but retired

  Scenario Outline: Every other spelling resolves to the same unit
    When the user lists units
    Then unit "<unit>" is also written "<alias>"

    Examples:
      | unit | alias   |
      | PCS  | PC      |
      | PCS  | PIECES  |
      | PCS  | EA      |
      | CAN  | CANS    |
      | TIN  | TINS    |
      | SHT  | SHEET   |
      | SHT  | LEMBAR  |
      | SHT  | LBR     |
      | PKT  | PACK    |
      | MTR  | METER   |
      | BOX  | CARTON  |

  Scenario Outline: An ambiguous spelling names no unit
    When the user lists units
    Then no unit is also written "<text>"

    Examples:
      | text   |
      | KALENG |
      | MT     |
      | LB     |
      | AMP    |

  Scenario: The units added for the ship supply carry their own names
    When the user lists units
    Then unit "VOL" is "Volume" with Coretax code "UM.0033"
    And unit "SCT" is "Sachet" with Coretax code "UM.0033"
    And unit "STRP" is "Strip" with Coretax code "UM.0033"
    And unit "MT" is "Metrik Ton" with Coretax code "UM.0001"
    And unit "OTH" is "Lainnya" with Coretax code "UM.0033"

  Scenario: Each DJP Coretax code is filed by its own unit
    When the user lists units
    Then every Coretax code from UM.0001 to UM.0033 is filed, only "UM.0033" by several units

  Scenario Outline: An alias is stored in its normal form
    When an operator adds the alias "<typed>" to unit "PCS"
    Then it is stored as "<stored>"

    Examples:
      | typed               | stored         |
      | biji uji            | BIJI UJI       |
      |   Biji    Uji  .    | BIJI UJI       |
      | biji uji...         | BIJI UJI       |

  Scenario Outline: An alias that is another text of a code or alias is refused
    When an operator adds the alias "<typed>" to unit "<unit>"
    Then the database refuses it

    Examples:
      | typed     | unit |
      | pcs       | PKT  |
      | Pcs.      | PCS  |
      | KG        | PCS  |
      | pieces    | PKT  |
      |  PIECES.  | PCS  |
      |    .      | PCS  |

  Scenario Outline: A unit code that is already a spelling of a unit is refused
    When an operator adds the unit code "<code>"
    Then the database refuses it

    Examples:
      | code    |
      | PIECES  |
      | pieces  |
      | Sheet.  |
      | PCS     |

  Scenario Outline: A unit code differing from another only in case is refused
    When an operator adds the unit code "<code>"
    Then the database refuses it

    Examples:
      | code |
      | pcs  |
      | Kg   |
