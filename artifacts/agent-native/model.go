package main

// Version of the native agent. 2.x = native (Windows service + MSI); 1.x = PowerShell agent.
var Version = "2.1.0"

type EnrolResp struct {
	Token          string `json:"token"`
	AgentID        int    `json:"agentId"`
	CheckinMinutes int    `json:"checkinMinutes"`
}

type Enforce struct {
	Hash           string   `json:"hash"`
	ScreenLockSecs int      `json:"screenLockSecs"`
	USB            string   `json:"usb"`
	RDP            string   `json:"rdp"`
	Guest          string   `json:"guest"`
	Autorun        string   `json:"autorun"`
	Firewall       string   `json:"firewall"`
	Web            *WebList `json:"web"`
	USBUntil       string   `json:"usbUntil"`
	USBAfter       string   `json:"usbAfter"`
}
type WebList struct {
	Block []string `json:"block"`
	Allow []string `json:"allow"`
}

type CheckinResp struct {
	OK             bool     `json:"ok"`
	State          string   `json:"state"`
	NewToken       string   `json:"newToken"`
	CheckinMinutes int      `json:"checkinMinutes"`
	PulseMinutes   int      `json:"pulseMinutes"`
	Enforce        *Enforce `json:"enforce"`
	Paused         bool     `json:"paused"`
	Uninstall      bool     `json:"uninstall"`
	UsbFileLog     bool     `json:"usbFileLog"`
	LatestNative   string   `json:"latestNativeVersion"`
	NativeSha256   string   `json:"nativeSha256"`
}

type Msg struct {
	ID        int    `json:"id"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	Link      string `json:"link"`
	Severity  string `json:"severity"`
	ExpiresAt string `json:"expiresAt"`
}

type PulseResp struct {
	Refresh   bool  `json:"refresh"`
	Msgs      []Msg `json:"msgs"`
	Paused    bool  `json:"paused"`
	Uninstall bool  `json:"uninstall"`
}

// State kept between runs (C:\ProgramData\NIYTRI\Agent\state.json; the token itself is DPAPI-protected separately)
type State struct {
	URL            string `json:"url"`
	DeviceID       string `json:"deviceId"`
	AgentID        int    `json:"agentId"`
	CheckinMinutes int    `json:"checkinMinutes"`
	PulseMinutes   int    `json:"pulseMinutes"`
	PolicyHash     string `json:"policyHash"`
	PolicyOK       bool   `json:"policyOk"`
	PolicyAt       string `json:"policyAt"`
	USBUntil       string `json:"usbUntil"`
	USBAfter       string `json:"usbAfter"`
	Paused         bool   `json:"paused"`
	InstalledAt    string `json:"installedAt"`
	MigratedFrom   string `json:"migratedFrom"`
}
