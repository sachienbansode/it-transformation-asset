package main

// 2.1.0 (ITH-258) USB file activity: files written, renamed or deleted on USB drives — file name, folder, size, time,
// drive and the Windows user. Never file contents. The platform watches the drives (Windows: ReadDirectoryChangesW,
// released at once when the drive is ejected); this file merges the burst of changes Windows reports for one copy into
// one event, keeps a local queue (offline-safe, at most 10,000) and sends it to IT Hub in batches of up to 500.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type USBDrive struct {
	Letter    string `json:"drive"`
	Label     string `json:"label"`
	VolSerial string `json:"volSerial"`
	Model     string `json:"model"`
	DevSerial string `json:"devSerial"`
}

// RawUSB is one change reported by the platform (Path is the full path, e.g. E:\Reports\q3.xlsx)
type RawUSB struct {
	Action  string // created | modified | deleted | renamed
	Path    string
	OldPath string
	Drive   USBDrive
}

type USBEvent struct {
	ID      string `json:"id"`
	At      string `json:"at"`
	Action  string `json:"action"`
	Path    string `json:"path"`
	OldPath string `json:"oldPath,omitempty"`
	Size    *int64 `json:"size,omitempty"`
	User    string `json:"user,omitempty"`
	USBDrive
}

type pend struct {
	action, oldPath, user string
	drive                 USBDrive
	first, last           time.Time
}

type usbLog struct {
	a       *Agent
	mu      sync.Mutex
	pending map[string]*pend
	queue   []USBEvent
	dropped int
	raw     chan RawUSB
	stop    chan struct{}
	running bool
	lastTx  time.Time
}

const usbQueueMax = 10000

var usbQuiet = 4 * time.Second // a file is final when Windows reports nothing more for it for this long (tests shrink it)

func newUSBLog(a *Agent) *usbLog {
	u := &usbLog{a: a, pending: map[string]*pend{}, raw: make(chan RawUSB, 4096)}
	u.load()
	return u
}

func (u *usbLog) file() string { return filepath.Join(u.a.P.DataDir(), "usb-queue.json") }
func (u *usbLog) load() {
	b, err := os.ReadFile(u.file())
	if err != nil {
		return
	}
	var q struct {
		Events  []USBEvent `json:"events"`
		Dropped int        `json:"dropped"`
	}
	if json.Unmarshal(b, &q) == nil {
		u.queue, u.dropped = q.Events, q.Dropped
	}
}
func (u *usbLog) save() {
	b, _ := json.Marshal(map[string]any{"events": u.queue, "dropped": u.dropped})
	_ = os.WriteFile(u.file(), b, 0600)
}

// noise Windows and Explorer write on every drive
func usbNoise(p string) bool {
	l := strings.ToLower(strings.ReplaceAll(p, "/", `\`))
	n := l[strings.LastIndex(l, `\`)+1:]
	return strings.Contains(l, `\system volume information`) || strings.Contains(l, `\$recycle.bin`) || strings.Contains(l, `\.trashes`) || strings.Contains(l, `\.spotlight-v100`) || strings.Contains(l, `\.fseventsd`) ||
		n == "thumbs.db" || n == "desktop.ini" || n == ".ds_store" || strings.HasPrefix(n, "~$") || strings.HasPrefix(n, "._") || strings.HasSuffix(n, ".tmp") || n == ""
}

// Start / stop watching (IT Hub can switch it off under Data collection; a paused agent does not watch)
func (u *usbLog) Set(on bool) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if on == u.running {
		return
	}
	u.running = on
	if on {
		u.stop = make(chan struct{})
		stop := u.stop
		go u.a.P.WatchUSB(stop, func(r RawUSB) {
			select {
			case u.raw <- r:
			default:
				u.mu.Lock()
				u.dropped++
				u.mu.Unlock()
			}
		})
		go u.merge(stop)
		u.a.P.Log("USB file activity: watching USB drives")
	} else {
		close(u.stop)
		u.a.P.Log("USB file activity: stopped")
	}
}

func (u *usbLog) merge(stop chan struct{}) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		select {
		case <-stop:
			u.finish(true)
			return
		case r := <-u.raw:
			u.add(r, time.Now())
		case <-t.C:
			u.finish(false)
		}
	}
}

func (u *usbLog) add(r RawUSB, now time.Time) {
	if usbNoise(r.Path) && (r.Action != "renamed" || usbNoise(r.OldPath)) {
		return
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	user := ""
	if p, ok := u.pending[r.Path]; ok {
		user = p.user
	}
	if user == "" {
		user = u.a.P.ConsoleUser()
	}
	switch r.Action {
	case "created", "modified":
		if p, ok := u.pending[r.Path]; ok {
			if p.action == "deleted" {
				p.action = "modified" // replaced
			}
			p.last = now
			return
		}
		u.pending[r.Path] = &pend{action: r.Action, user: user, drive: r.Drive, first: now, last: now}
	case "deleted":
		if p, ok := u.pending[r.Path]; ok && p.action == "created" {
			delete(u.pending, r.Path) // written and removed again within seconds: a temporary file
			return
		}
		u.pending[r.Path] = &pend{action: "deleted", user: user, drive: r.Drive, first: now, last: now}
	case "renamed":
		if p, ok := u.pending[r.OldPath]; ok && (p.action == "created" || p.action == "modified") {
			delete(u.pending, r.OldPath) // copied under a temporary name, then renamed: one copy
			p.last = now
			if usbNoise(r.Path) {
				return
			}
			u.pending[r.Path] = p
			return
		}
		if usbNoise(r.Path) {
			return
		}
		if usbNoise(r.OldPath) { // saved under a temporary name (e.g. .tmp), then renamed: a new file
			u.pending[r.Path] = &pend{action: "created", user: user, drive: r.Drive, first: now, last: now}
			return
		}
		u.pending[r.Path] = &pend{action: "renamed", oldPath: r.OldPath, user: user, drive: r.Drive, first: now, last: now}
	}
}

// relative path on the drive: E:\Reports\q3.xlsx -> \Reports\q3.xlsx
func onDrive(p, letter string) string {
	if letter != "" && strings.HasPrefix(strings.ToUpper(p), strings.ToUpper(letter)) {
		p = p[len(letter):]
	}
	if !strings.HasPrefix(p, `\`) && !strings.HasPrefix(p, "/") {
		p = `\` + p
	}
	return p
}

func (u *usbLog) finish(all bool) {
	u.mu.Lock()
	defer u.mu.Unlock()
	now := time.Now()
	n := 0
	for path, p := range u.pending {
		if !all && now.Sub(p.last) < usbQuiet {
			continue
		}
		delete(u.pending, path)
		ev := USBEvent{ID: nonce(), At: p.first.UTC().Format(time.RFC3339), Action: p.action, Path: onDrive(path, p.drive.Letter), User: p.user, USBDrive: p.drive}
		if p.oldPath != "" {
			ev.OldPath = onDrive(p.oldPath, p.drive.Letter)
		}
		if p.action != "deleted" {
			fi, err := os.Stat(path)
			if err != nil {
				continue // gone already (temporary file) or the drive was pulled out
			}
			if fi.IsDir() {
				continue
			}
			sz := fi.Size()
			ev.Size = &sz
		}
		if len(u.queue) >= usbQueueMax {
			u.queue = u.queue[1:]
			u.dropped++
		}
		u.queue = append(u.queue, ev)
		n++
	}
	if n > 0 {
		u.save()
	}
}

// Send what is queued: every minute, or at once when 200 are waiting. Kept locally while IT Hub cannot be reached.
func (u *usbLog) Flush(force bool) {
	u.mu.Lock()
	if len(u.queue) == 0 || (!force && len(u.queue) < 200 && time.Since(u.lastTx) < unit) {
		u.mu.Unlock()
		return
	}
	batch := append([]USBEvent(nil), u.queue[:min(500, len(u.queue))]...)
	dropped := u.dropped
	u.mu.Unlock()
	var r struct {
		Stored int  `json:"stored"`
		Off    bool `json:"off"`
	}
	err := u.a.c.call("POST", "/agent/v1/usb-events", map[string]any{"events": batch, "dropped": dropped}, &r, true)
	u.mu.Lock()
	defer u.mu.Unlock()
	u.lastTx = time.Now()
	if err != nil {
		u.a.P.Log("USB file activity not sent (kept, %d waiting): %v", len(u.queue), err)
		return
	}
	u.queue = u.queue[len(batch):]
	u.dropped -= dropped
	u.save()
	u.a.P.Log("USB file activity sent: %d event(s), %d stored", len(batch), r.Stored)
}

func (u *usbLog) Waiting() int { u.mu.Lock(); defer u.mu.Unlock(); return len(u.queue) }
