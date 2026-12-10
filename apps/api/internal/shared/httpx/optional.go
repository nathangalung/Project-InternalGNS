package httpx

import "encoding/json"

// OptionalText tells an absent key from null.
type OptionalText struct {
	Set   bool
	Value *string
}

// UnmarshalJSON marks present keys.
func (o *OptionalText) UnmarshalJSON(b []byte) error {
	o.Set = true
	return json.Unmarshal(b, &o.Value)
}
