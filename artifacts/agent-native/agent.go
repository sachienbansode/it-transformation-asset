package main

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
)

// Platform is everything that touches the computer itself (Windows in production, a fake in tests).
type Platform interface {
	DataDir() string
	Log(format string, a ...any)
	ReadConfig() (serverURL, installKey string) // written by the MSI (HKLM\SOFTWARE\NIYTRI\Agent)
	ClearInstallKey()
	LoadToken() (string, error)
	SaveToken(t string) error
	MigrateOld() (url, token, deviceID string, ok bool) // PowerShell agent 1.x on this computer
	RemoveOld()
	EnrolInfo() map[string]any
	Health(lastCPU *CPUMark) map[string]any
	ApplyPolicy(e *Enforce) map[string]string
	RevertUSBIfDue(st *State) bool
	Notify(m Msg)
	Uninstall() error
	WatchUSB(stop <-chan struct{}, emit func(RawUSB)) // 2.1.0: until stop is closed
	ConsoleUser() string                              // Windows user signed in at the computer
	LoadState() (State, error)
	SaveState(st State) error
}

type CPUMark struct {
	At     time.Time
	CPUSec float64
}

type Agent struct {
	P       Platform
	st      State
	c       *Client
	mu      sync.Mutex
	kick    chan struct{}
	stop    chan struct{}
	cpu     CPUMark
	stopped bool
	usb     *usbLog
}

func NewAgent(p Platform) *Agent {
	return &Agent{P: p, kick: make(chan struct{}, 1), stop: make(chan struct{})}
}

var errRemoved = errors.New("device removed in IT Hub")

// unit for the admin-set intervals (minutes); tests shrink it
var unit = time.Minute

// Init: load state, migrate from the PowerShell agent, or enrol with the installation key.
func (a *Agent) Init() error {
	st, _ := a.P.LoadState()
	a.st = st
	url, key := a.P.ReadConfig()
	if url != "" {
		a.st.URL = strings.TrimRight(url, "/")
	}
	tok, _ := a.P.LoadToken()
	if tok == "" {
		if mu, mt, md, ok := a.P.MigrateOld(); ok {
			if a.st.URL == "" {
				a.st.URL = mu
			}
			a.st.DeviceID, tok = md, mt
			if err := a.P.SaveToken(tok); err != nil {
				return fmt.Errorf("save token: %w", err)
			}
			a.st.MigratedFrom = "PowerShell agent"
			a.P.Log("Took over the device identity from the PowerShell agent")
			a.P.RemoveOld()
		}
	}
	if !strings.HasPrefix(a.st.URL, "https://") && !strings.HasPrefix(a.st.URL, "http://localhost") && !strings.HasPrefix(a.st.URL, "http://127.0.0.1") {
		return fmt.Errorf("IT Hub address must start with https:// (got %q)", a.st.URL)
	}
	if a.st.DeviceID == "" {
		a.st.DeviceID = newDeviceID()
	}
	if a.st.InstalledAt == "" {
		a.st.InstalledAt = time.Now().UTC().Format(time.RFC3339)
	}
	if tok == "" {
		if key == "" {
			return errors.New("no installation key — install with INSTALLKEY=XXXX-XXXX-XXXX-XXXX")
		}
		c := newClient(a.st.URL, "")
		body := a.P.EnrolInfo()
		body["code"], body["deviceId"], body["agentVersion"] = key, a.st.DeviceID, Version
		var r EnrolResp
		if err := c.call("POST", "/agent/v1/enrol", body, &r, false); err != nil {
			return fmt.Errorf("enrolment failed: %w", err)
		}
		tok = r.Token
		if err := a.P.SaveToken(tok); err != nil {
			return fmt.Errorf("save token: %w", err)
		}
		a.st.AgentID, a.st.CheckinMinutes = r.AgentID, r.CheckinMinutes
		a.P.ClearInstallKey()
		a.P.Log("Enrolled as device %d", r.AgentID)
	}
	a.c = newClient(a.st.URL, tok)
	a.usb = newUSBLog(a)
	if a.st.CheckinMinutes < 5 {
		a.st.CheckinMinutes = 15
	}
	if a.st.PulseMinutes < 1 {
		a.st.PulseMinutes = 1
	}
	return a.P.SaveState(a.st)
}

func newDeviceID() string { n := nonce(); return n }

func (a *Agent) Kick() {
	select {
	case a.kick <- struct{}{}:
	default:
	}
}
func (a *Agent) Stop() {
	a.mu.Lock()
	if !a.stopped {
		a.stopped = true
		close(a.stop)
	}
	a.mu.Unlock()
}

// Run: health report every CheckinMinutes, online signal every PulseMinutes; both admin-set in IT Hub.
func (a *Agent) Run() {
	// online signal first: learn whether IT paused or removed this agent before collecting anything
	nextPulse := time.Now()
	nextCheckin := time.Now().Add(2 * time.Second)
	for {
		if a.P.RevertUSBIfDue(&a.st) {
			_ = a.P.SaveState(a.st)
		}
		if !a.st.Paused {
			a.usb.Flush(false)
		}
		now := time.Now()
		if !a.st.Paused && !now.Before(nextCheckin) {
			err := a.Checkin()
			nextCheckin = time.Now().Add(time.Duration(a.st.CheckinMinutes) * unit)
			if errors.Is(err, errRemoved) {
				a.selfRemove("the device was removed in IT Hub")
				return
			}
			if err != nil {
				a.P.Log("Report failed: %v", err)
				nextCheckin = time.Now().Add(5 * unit)
			}
		}
		if !now.Before(nextPulse) {
			r, err := a.Pulse()
			every := time.Duration(a.st.PulseMinutes) * unit
			if a.st.Paused {
				every = 15 * unit
			}
			nextPulse = time.Now().Add(every)
			if errors.Is(err, errRemoved) {
				a.selfRemove("the device was removed in IT Hub")
				return
			}
			if err == nil {
				if r.Uninstall {
					a.selfRemove("IT asked to remove the agent")
					return
				}
				if r.Paused != a.st.Paused {
					a.st.Paused = r.Paused
					_ = a.P.SaveState(a.st)
					if r.Paused {
						a.usb.Set(false)
					}
					a.P.Log("Agent %s by IT", map[bool]string{true: "paused", false: "resumed"}[r.Paused])
					if !r.Paused {
						nextCheckin = time.Now()
					}
				}
				for _, m := range r.Msgs {
					a.P.Notify(m)
				}
				if r.Refresh && !a.st.Paused {
					nextCheckin = time.Now()
				}
			}
		}
		wait := time.Until(nextPulse)
		if !a.st.Paused && time.Until(nextCheckin) < wait {
			wait = time.Until(nextCheckin)
		}
		if wait < time.Second {
			wait = time.Second
		}
		if wait > unit {
			wait = unit // re-check the USB window at least every minute
		}
		select {
		case <-a.stop:
			return
		case <-a.kick:
			nextCheckin = time.Now()
		case <-time.After(wait):
		}
	}
}

func isGone(err error) bool { var h *HTTPError; return errors.As(err, &h) && h.Status == 410 }

func (a *Agent) Checkin() error {
	h := a.P.Health(&a.cpu)
	body := map[string]any{"agentVersion": Version, "health": h}
	var r CheckinResp
	if err := a.c.call("POST", "/agent/v1/checkin", body, &r, true); err != nil {
		if isGone(err) {
			return errRemoved
		}
		return err
	}
	if r.CheckinMinutes >= 5 {
		a.st.CheckinMinutes = r.CheckinMinutes
	}
	if r.PulseMinutes >= 1 {
		a.st.PulseMinutes = r.PulseMinutes
	}
	if r.NewToken != "" && len(r.NewToken) == 64 {
		if err := a.P.SaveToken(r.NewToken); err == nil {
			a.c.Token = r.NewToken
			a.P.Log("Device token rotated")
		}
	}
	if r.Paused {
		a.st.Paused = true
	}
	// 2.1.0: USB file activity, switched on / off by IT Hub (Agent Settings › Data collection)
	a.usb.Set(r.UsbFileLog && !a.st.Paused)
	if r.Enforce != nil {
		a.applyPolicy(r.Enforce)
	}
	_ = a.P.SaveState(a.st)
	if r.Uninstall {
		go a.selfRemove("IT asked to remove the agent")
	}
	a.P.Log("Report OK: %s", r.State)
	return nil
}

// apply device policy only when it changed, failed last time, or every 3 hours (keeps runs light)
func (a *Agent) applyPolicy(e *Enforce) {
	prevAt, _ := time.Parse(time.RFC3339, a.st.PolicyAt)
	if e.Hash == a.st.PolicyHash && a.st.PolicyOK && time.Since(prevAt) < 3*time.Hour && e.USBUntil == "" {
		return
	}
	res := a.P.ApplyPolicy(e)
	ok := true
	for _, v := range res {
		if v != "ok" {
			ok = false
		}
	}
	a.st.USBUntil, a.st.USBAfter = e.USBUntil, e.USBAfter
	if err := a.c.call("POST", "/agent/v1/policy-result", map[string]any{"hash": e.Hash, "results": res}, nil, true); err != nil {
		a.P.Log("Policy result not sent: %v", err)
		return
	}
	a.st.PolicyHash, a.st.PolicyOK, a.st.PolicyAt = e.Hash, ok, time.Now().UTC().Format(time.RFC3339)
	a.P.Log("Device policy %s applied: %v", e.Hash, res)
}

func (a *Agent) Pulse() (PulseResp, error) {
	var r PulseResp
	err := a.c.call("GET", "/agent/v1/pulse", nil, &r, true)
	if err != nil && isGone(err) {
		return r, errRemoved
	}
	return r, err
}

// selfRemove: tell IT Hub, then uninstall the MSI (the agent runs as SYSTEM, so this works without the user)
func (a *Agent) selfRemove(why string) {
	a.P.Log("Removing the agent: %s", why)
	if a.usb != nil {
		a.usb.Set(false)
		a.usb.Flush(true)
	}
	_ = a.c.call("POST", "/agent/v1/uninstalling", map[string]any{"reason": why}, nil, true)
	if err := a.P.Uninstall(); err != nil {
		a.P.Log("Uninstall failed: %v", err)
	}
	a.Stop()
}
