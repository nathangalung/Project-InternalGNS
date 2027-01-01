Feature: User management lifecycle
  Superadmin must register staff accounts, edit profile,
  and reset passwords with the role enum enforced.

  Background:
    Given an authenticated user with id 1

  Scenario: Create user with valid payload
    When the user creates a staff account
    Then the response status is 201
    And the response contains a user id

  Scenario: Reject create with empty email
    When the user creates a staff account with empty email
    Then the response status is 422

  Scenario: Reject create with weak password
    When the user creates a staff account with password "short"
    Then the response status is 422

  Scenario: Reject create with invalid role
    When the user creates a staff account with role "invalid"
    Then the response status is 422

  Scenario: Reject duplicate email
    Given an existing staff account
    When the user creates a staff account with the seeded email
    Then the response status is 409

  Scenario: Read user detail
    Given an existing staff account
    When the user reads the staff account
    Then the response status is 200
    And the user email matches the seeded value

  Scenario: Update user name
    Given an existing staff account
    When the user updates the staff name
    Then the response status is 200
    When the user reads the staff account
    Then the response status is 200
    And the user name reflects the update

  Scenario: Change password succeeds
    Given an existing staff account
    When the user changes the password to "Newpass1234!"
    Then the response status is 204

  Scenario: Change password rejects weak input
    Given an existing staff account
    When the user changes the password to "short"
    Then the response status is 422

  Scenario: List filters by role
    Given an existing staff account
    When the user lists staff filtered by role "operational"
    Then the response status is 200
    And the staff list contains at least 1 row

  Scenario: Reject create with a malformed email
    When the user creates a staff account with email "SCOUT-not-an-email"
    Then the response status is 422

  Scenario Outline: Reject passwords the policy refuses
    When the user creates a staff account with password "<password>"
    Then the response status is 422

    Examples:
      | password  |
      | aaaaaaaa  |
      | Rahasia1  |
      | rahasia1! |
      | Rah1!     |

  Scenario: Reject a password over 72 bytes
    When the user creates a staff account with an oversized password
    Then the response status is 422

  Scenario: Update to an email another account holds returns conflict
    Given an existing staff account
    And a second staff account
    When the user updates the second account to the first email
    Then the response status is 409

  Scenario: An inactive account stays readable and can be reactivated
    Given an existing staff account
    When the user deactivates the staff account
    Then the response status is 200
    When the user reads the staff account
    Then the response status is 200
    And the staff account is inactive
    When the user reactivates the staff account
    Then the response status is 200
    And the staff account is active

  Scenario: An address kept from the older email rule stays editable
    Given an existing staff account
    And its email was stored under the older rule
    When the user deactivates the staff account
    Then the response status is 200
    When the user changes the staff email to an address the rule refuses
    Then the response status is 422

  Scenario: Names are stored trimmed
    When the user creates a staff account with a padded name
    Then the response status is 201
    And the user name has no padding

  Scenario Outline: Emails are stored without their padding
    Given an existing staff account
    When the user <action> with the email wrapped in <padding>
    Then the response status is <status>
    And the user email matches the seeded value
    When the user reads the staff account
    Then the user email matches the seeded value

    Examples:
      | action                    | padding  | status |
      | creates a staff account   | a tab    | 201    |
      | updates the staff account | newlines | 200    |

  Scenario Outline: The last active superadmin cannot be demoted or deactivated
    Given the only active superadmin account
    When the user sets that superadmin to role "<role>" and active <active>
    Then the response status is 409
    And the problem detail is "Minimal 1 Super Admin harus tetap aktif. Peran dan status akun ini tidak dapat diubah."

    Examples:
      | role       | active |
      | finance    | true   |
      | superadmin | false  |

  Scenario: A search matches wildcard characters literally
    Given staff accounts named "a_b" and "axb"
    When the user searches staff for "a_b"
    Then the response status is 200
    And the staff list holds only "a_b"

  Scenario: Paging returns a single page and the full total
    Given 3 staff accounts sharing a name
    When the user lists that name with limit 2 and offset 0
    Then the response status is 200
    And the staff list has 2 rows of 3
    When the user lists that name with limit 2 and offset 2
    Then the staff list has 1 row of 3

  Scenario: An unknown account is not found
    When the user reads an unknown staff account
    Then the response status is 404

  Scenario: A non-numeric id is a bad request
    When the user reads the staff account "abc"
    Then the response status is 400

  Scenario Outline: A name must fit the column
    When the user creates a staff account with a <length>-character name
    Then the response status is <status>

    Examples:
      | length | status |
      | 255    | 201    |
      | 256    | 422    |

  Scenario: A mixed-case email is stored in lower case
    When the user creates a staff account with a mixed-case email
    Then the response status is 201
    And the stored email is the lower-case form

  Scenario: An email that differs only in case is taken
    Given an existing staff account
    When the user creates a staff account with the seeded email in upper case
    Then the response status is 409

  Scenario: Moving an account to another's email in another case is taken
    Given an existing staff account
    And a second staff account
    When the user updates the second account to the first email in upper case
    Then the response status is 409

  Scenario Outline: The password policy counts characters and bytes as bcrypt does
    When the user creates a staff account with the password "<prefix>" followed by <count> "<filler>"
    Then the response status is <status>

    Examples: the floor is 8 characters, counted as characters
      | prefix  | count | filler | status |
      | Abcde1! | 1     | x      | 201    |
      | Abcde1! | 0     | x      | 422    |
      | Äb1!    | 3     | ö      | 422    |
      | Äb1!    | 4     | ö      | 201    |

    Examples: the ceiling is 72 bytes, counted as bytes
      | prefix | count | filler | status |
      | A1!    | 69    | a      | 201    |
      | A1!    | 70    | a      | 422    |
      | A1!    | 23    | €      | 201    |
      | A1!    | 24    | €      | 422    |

    Examples: a space or a non-Latin capital counts like any other
      | prefix     | count | filler | status |
      | Kata Sandi | 1     | 1      | 201    |
      | ärger!1    | 1     | Ü      | 201    |
      | rahasia!1  | 1     | ü      | 422    |

  Scenario Outline: An admin reset follows the same byte ceiling
    Given an existing staff account
    When the user resets the password to "<prefix>" followed by <count> "<filler>"
    Then the response status is <status>

    Examples:
      | prefix | count | filler | status |
      | A1!    | 23    | €      | 204    |
      | A1!    | 24    | €      | 422    |

  Scenario: With a second active superadmin either may step down, then the other may not
    Given the only active superadmin account
    And a second active superadmin account
    When the user sets that superadmin to role "finance" and active true
    Then the response status is 200
    When the user sets the second superadmin to role "operational" and active true
    Then the response status is 409
    And the problem detail is "Minimal 1 Super Admin harus tetap aktif. Peran dan status akun ini tidak dapat diubah."

  Scenario: An inactive superadmin does not keep the last active superadmin replaceable
    Given the only active superadmin account
    And an inactive superadmin account
    When the user sets that superadmin to role "superadmin" and active false
    Then the response status is 409

  Scenario: The last active superadmin may still be renamed
    Given the only active superadmin account
    When the user renames that superadmin
    Then the response status is 200
    And the staff account is active

  Scenario: A deactivated superadmin can be brought back while another holds the role
    Given the only active superadmin account
    And an inactive superadmin account
    When the user reactivates the inactive superadmin
    Then the response status is 200
    And the staff account is active

  Scenario: An account created inactive is stored inactive
    When the user creates a staff account that starts inactive
    Then the response status is 201
    And the staff account is inactive

  Scenario Outline: An email with inner whitespace or only whitespace is refused
    Given an existing staff account
    When the user changes the staff email to "<email>"
    Then the response status is 422

    Examples:
      | email                |
      | nama orang@x.test    |
      |                      |
