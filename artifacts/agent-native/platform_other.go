//go:build !windows

// Test platform: lets the agent core run on Linux against a local IT Hub (integration tests).
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

type FakePlatform struct {
	Dir, URL, Key string
	mu            sync.Mutex
	Notified      []Msg
	Applied       []*Enforce
	Uninstalled   bool
	Hostname      string
	Serial        string
	Logs          []string
	USBDir        string // test: this folder plays a USB drive (polled)
	User          string
}

func (p *FakePlatform) ConsoleUser() string { return p.User }

// WatchUSB (test): poll USBDir every 200 ms and report created / modified / deleted files like Windows would
func (p *FakePlatform) WatchUSB(stop <-chan struct{}, emit func(RawUSB)) {
	if p.USBDir == "" {
		<-stop
		return
	}
	d := USBDrive{Letter: p.USBDir, Label: "TESTUSB", VolSerial: "1A2B-3C4D", Model: "SanDisk Ultra", DevSerial: "4C530001"}
	seen := map[string][2]int64{}
	scan := func(report bool) {
		now := map[string][2]int64{}
		_ = filepath.Walk(p.USBDir, func(path string, fi os.FileInfo, err error) error {
			if err == nil && !fi.IsDir() {
				now[path] = [2]int64{fi.Size(), fi.ModTime().UnixNano()}
			}
			return nil
		})
		if report {
			for k, v := range now {
				if o, ok := seen[k]; !ok {
					emit(RawUSB{Action: "created", Path: k, Drive: d})
				} else if o != v {
					emit(RawUSB{Action: "modified", Path: k, Drive: d})
				}
			}
			for k := range seen {
				if _, ok := now[k]; !ok {
					emit(RawUSB{Action: "deleted", Path: k, Drive: d})
				}
			}
		}
		seen = now
	}
	scan(false)
	t := time.NewTicker(200 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-stop:
			return
		case <-t.C:
			scan(true)
		}
	}
}

func (p *FakePlatform) DataDir() string { return p.Dir }
func (p *FakePlatform) Log(f string, a ...any) {
	p.mu.Lock()
	defer p.mu.Unlock()
	line := time.Now().Format("15:04:05 ") + fmt.Sprintf(f, a...)
	p.Logs = append(p.Logs, line)
	if os.Getenv("AGENT_DEBUG") != "" {
		fmt.Println(line)
	}
}
func (p *FakePlatform) ReadConfig() (string, string) { return p.URL, p.Key }
func (p *FakePlatform) ClearInstallKey()             { p.Key = "" }
func (p *FakePlatform) LoadToken() (string, error) {
	b, err := os.ReadFile(filepath.Join(p.Dir, "token.dat"))
	return string(b), err
}
func (p *FakePlatform) SaveToken(t string) error {
	return os.WriteFile(filepath.Join(p.Dir, "token.dat"), []byte(t), 0600)
}
func (p *FakePlatform) MigrateOld() (string, string, string, bool) {
	b, err := os.ReadFile(filepath.Join(p.Dir, "old.json"))
	if err != nil {
		return "", "", "", false
	}
	var o struct{ URL, Token, DeviceID string }
	_ = json.Unmarshal(b, &o)
	return o.URL, o.Token, o.DeviceID, o.Token != ""
}
func (p *FakePlatform) RemoveOld() {
	_ = os.Rename(filepath.Join(p.Dir, "old.json"), filepath.Join(p.Dir, "old.removed"))
}
func (p *FakePlatform) EnrolInfo() map[string]any {
	return map[string]any{"hostname": p.Hostname, "serial": p.Serial, "manufacturer": "Test", "model": "Test", "platform": "Workstation", "osName": "Windows 11 Pro", "osVersion": "10.0.22631"}
}
func (p *FakePlatform) Health(m *CPUMark) map[string]any {
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	return map[string]any{"hostname": p.Hostname, "serial": p.Serial, "platform": "Workstation", "os": map[string]any{"name": "Windows 11 Pro", "build": "22631"},
		"disks": []map[string]any{{"drive": "C:", "sizeGb": 200, "freeGb": 100, "freePct": 50}}, "security": map[string]any{"av": []map[string]any{{"name": "Microsoft Defender", "enabled": true, "upToDate": true}}},
		"agent": map[string]any{"version": Version, "kind": "native", "self": map[string]any{"runCpuSec": 0.1, "runMemMb": float64(ms.Sys) / 1e6}}}
}
func (p *FakePlatform) ApplyPolicy(e *Enforce) map[string]string {
	p.mu.Lock()
	p.Applied = append(p.Applied, e)
	p.mu.Unlock()
	r := map[string]string{}
	if e.USB != "" {
		r["usb"] = "ok"
	}
	if e.ScreenLockSecs > 0 {
		r["screenLockMins"] = "ok"
	}
	if e.Firewall != "" {
		r["firewall"] = "ok"
	}
	if e.RDP != "" {
		r["rdp"] = "ok"
	}
	if e.Web != nil {
		r["web"] = "ok"
	}
	return r
}
func (p *FakePlatform) RevertUSBIfDue(st *State) bool { return false }
func (p *FakePlatform) Notify(m Msg)                  { p.mu.Lock(); p.Notified = append(p.Notified, m); p.mu.Unlock() }
func (p *FakePlatform) Uninstall() error {
	p.mu.Lock()
	p.Uninstalled = true
	p.mu.Unlock()
	return nil
}
func (p *FakePlatform) LoadState() (State, error) {
	var s State
	b, err := os.ReadFile(filepath.Join(p.Dir, "state.json"))
	if err == nil {
		err = json.Unmarshal(b, &s)
	}
	return s, err
}
func (p *FakePlatform) SaveState(s State) error {
	b, _ := json.MarshalIndent(s, "", " ")
	return os.WriteFile(filepath.Join(p.Dir, "state.json"), b, 0600)
}
