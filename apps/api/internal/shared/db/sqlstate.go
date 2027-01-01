package db

// SQLSTATE codes must match db/functions ERRCODEs.
const (
	// SQLStateRaiseException is a bare RAISE.
	SQLStateRaiseException = "P0001"
	// SQLStateVersionMismatch is a stale version.
	SQLStateVersionMismatch = "P0010"
	// SQLStateNotFound is a missing row.
	SQLStateNotFound = "P0011"
	// SQLStateInvalidTransition is a refused transition.
	SQLStateInvalidTransition = "P0012"
	// SQLStateBlockedByRelated means related state forbids.
	SQLStateBlockedByRelated = "P0013"
	// SQLStateValidation is rejected function input.
	SQLStateValidation = "P0014"
	// SQLStateEditLocked is another editor's lock.
	SQLStateEditLocked = "P0015"
	// SQLStateUnpricedLine flags unpriced finalisation.
	SQLStateUnpricedLine = "P0100"

	SQLStateUniqueViolation           = "23505"
	SQLStateForeignKeyViolation       = "23503"
	SQLStateNotNullViolation          = "23502"
	SQLStateCheckViolation            = "23514"
	SQLStateInvalidTextRepresentation = "22P02"
	SQLStateNumericOutOfRange         = "22003"
	SQLStateLockNotAvailable          = "55P03"
	SQLStateDeadlockDetected          = "40P01"

	// Unstorable input data exceptions.
	SQLStateStringDataRightTruncation = "22001"
	SQLStateInvalidDatetimeFormat     = "22007"
	SQLStateDatetimeFieldOverflow     = "22008"
	SQLStateCharacterNotInRepertoire  = "22021"
)
