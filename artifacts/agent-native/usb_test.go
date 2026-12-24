//go:build !windows

package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestUSBMerge(t *testing.T) {
	dir := t.TempDir()
	p := &FakePlatform{Dir: dir, User: `CORP\emp1`}
	a := NewAgent(p)
	u := newUSBLog(a)
	d := USBDrive{Letter: dir, Label: "STICK"}
	w := func(n string, b int) string {
		f := filepath.Join(dir, n)
		_ = os.MkdirAll(filepath.Dir(f), 0700)
		_ = os.WriteFile(f, make([]byte, b), 0600)
		return f
	}
	t0 := time.Now().Add(-time.Minute)
	// 1. a copy: created + many modified -> one "created" with the final size
	f1 := w(`Reports/q3.xlsx`, 2048)
	u.add(RawUSB{Action: "created", Path: f1, Drive: d}, t0)
	for i := 0; i < 5; i++ {
		u.add(RawUSB{Action: "modified", Path: f1, Drive: d}, t0)
	}
	// 2. temporary file written and deleted -> nothing
	f2 := filepath.Join(dir, "x.part")
	u.add(RawUSB{Action: "created", Path: f2, Drive: d}, t0)
	u.add(RawUSB{Action: "deleted", Path: f2, Drive: d}, t0)
	// 3. saved as .tmp then renamed -> one created
	f3 := w("contract.docx", 10)
	u.add(RawUSB{Action: "created", Path: filepath.Join(dir, "a.tmp"), Drive: d}, t0)
	u.add(RawUSB{Action: "renamed", OldPath: filepath.Join(dir, "a.tmp"), Path: f3, Drive: d}, t0)
	// 4. noise ignored
	u.add(RawUSB{Action: "created", Path: filepath.Join(dir, "System Volume Information", "x"), Drive: d}, t0)
	u.add(RawUSB{Action: "created", Path: filepath.Join(dir, "Thumbs.db"), Drive: d}, t0)
	// 5. plain rename and delete of existing files
	f5 := w("new name.pdf", 5)
	u.add(RawUSB{Action: "renamed", OldPath: filepath.Join(dir, "old name.pdf"), Path: f5, Drive: d}, t0)
	u.add(RawUSB{Action: "deleted", Path: filepath.Join(dir, "gone.txt"), Drive: d}, t0)
	u.finish(false)
	got := map[string]USBEvent{}
	for _, e := range u.queue {
		got[e.Action+" "+filepath.Base(e.Path)] = e
	}
	if len(u.queue) != 4 {
		t.Fatalf("want 4 events, got %d: %+v", len(u.queue), u.queue)
	}
	if e, ok := got["created q3.xlsx"]; !ok || e.Size == nil || *e.Size != 2048 || e.User != `CORP\emp1` || e.Label != "STICK" {
		t.Fatalf("copy: %+v", e)
	}
	if _, ok := got["created contract.docx"]; !ok {
		t.Fatal("tmp rename not merged")
	}
	if e, ok := got["renamed new name.pdf"]; !ok || filepath.Base(e.OldPath) != "old name.pdf" {
		t.Fatalf("rename: %+v", e)
	}
	if e, ok := got["deleted gone.txt"]; !ok || e.Size != nil {
		t.Fatalf("delete: %+v", e)
	}
	// queue survives a restart
	u2 := newUSBLog(a)
	if len(u2.queue) != 4 {
		t.Fatalf("queue not kept: %d", len(u2.queue))
	}
	// a file still being written is not final yet
	u.add(RawUSB{Action: "created", Path: w("busy.iso", 1), Drive: d}, time.Now())
	u.finish(false)
	if len(u.queue) != 4 {
		t.Fatal("busy file finalised too early")
	}
}
