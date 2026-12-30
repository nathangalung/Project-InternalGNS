package purchases

var statusLabels = map[Status]string{
	StatusOrdered:   "Dipesan",
	StatusShipped:   "Dikirim",
	StatusReceived:  "Diterima",
	StatusCancelled: "Dibatalkan",
}

// StatusLabel returns the Indonesian label.
func StatusLabel(s Status) string {
	if l, ok := statusLabels[s]; ok {
		return l
	}
	return string(s)
}

func move(to Status, requiresNote bool) Transition {
	return Transition{To: to, Label: StatusLabel(to), RequiresNote: requiresNote}
}

// Transitions mirrors fn_change_purchase_status.
var Transitions = map[Status][]Transition{
	StatusOrdered:  {move(StatusShipped, false), move(StatusReceived, false), move(StatusCancelled, true)},
	StatusShipped:  {move(StatusOrdered, false), move(StatusReceived, false), move(StatusCancelled, true)},
	StatusReceived: {move(StatusCancelled, true)},
}

// AllowedTransitions copies the moves.
func AllowedTransitions(from Status) []Transition {
	return append([]Transition{}, Transitions[from]...)
}
