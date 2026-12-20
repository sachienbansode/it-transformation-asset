//go:build windows

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	wtsapi            = windows.NewLazySystemDLL("wtsapi32.dll")
	procWTSSendMessage = wtsapi.NewProc("WTSSendMessageW")
	kernel32          = windows.NewLazySystemDLL("kernel32.dll")
	procActiveSession = kernel32.NewProc("WTSGetActiveConsoleSessionId")
)

// Notify shows IT's message on the signed-in user's screen (a small Windows message box that closes itself after
// 60 seconds; the service never waits for it) and keeps it in inbox.json for the tray app.
func (p *WinPlatform) Notify(m Msg) {
	p.saveInbox(m)
	sid, _, _ := procActiveSession.Call()
	if uint32(sid) == 0xFFFFFFFF {
		return
	}
	title := "NIYTRI — " + m.Title
	body := m.Body
	if m.Link != "" {
		body += "\n\n" + m.Link
	}
	t, _ := windows.UTF16FromString(title)
	b, _ := windows.UTF16FromString(body)
	style := uint32(0x40) // MB_ICONINFORMATION
	switch m.Severity {
	case "warning":
		style = 0x30
	case "critical":
		style = 0x10
	}
	style |= 0x00040000 | 0x00010000 // MB_TOPMOST | MB_SETFOREGROUND
	var resp uint32
	procWTSSendMessage.Call(0, uintptr(sid), uintptr(unsafe.Pointer(&t[0])), uintptr((len(t)-1)*2), uintptr(unsafe.Pointer(&b[0])), uintptr((len(b)-1)*2), uintptr(style), 60, uintptr(unsafe.Pointer(&resp)), 0)
	p.Log("Notification %d shown: %s", m.ID, m.Title)
}

func (p *WinPlatform) saveInbox(m Msg) {
	fn := filepath.Join(p.dir, "inbox.json")
	var list []Msg
	if b, err := os.ReadFile(fn); err == nil {
		_ = json.Unmarshal(b, &list)
	}
	keep := []Msg{}
	for _, x := range list {
		if t, err := time.Parse(time.RFC3339, x.ExpiresAt); err == nil && t.After(time.Now()) {
			keep = append(keep, x)
		}
	}
	keep = append(keep, m)
	if len(keep) > 20 {
		keep = keep[len(keep)-20:]
	}
	b, _ := json.Marshal(keep)
	_ = os.WriteFile(fn, b, 0644)
}
