package validate

// Client pick messages.
const (
	ClientPickMessage  = "Pilih klien."
	ContactPickMessage = "Pilih narahubung."
)

// ClientChoice checks client and optional contact.
func ClientChoice(clientID int64, contactID *int64) map[string]string {
	f := Fields{}
	if clientID <= 0 {
		f.Add("clientId", ClientPickMessage)
	}
	if contactID != nil && *contactID <= 0 {
		f.Add("contactId", ContactPickMessage)
	}
	return f.Result()
}
