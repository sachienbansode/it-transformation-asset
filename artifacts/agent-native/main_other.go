//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/signal"
	"time"
)

// Test runner: AGENT_URL, AGENT_KEY, AGENT_DIR, AGENT_HOST, AGENT_SERIAL; runs the agent core against a local IT Hub.
func main() {
	p := &FakePlatform{Dir: os.Getenv("AGENT_DIR"), URL: os.Getenv("AGENT_URL"), Key: os.Getenv("AGENT_KEY"), Hostname: os.Getenv("AGENT_HOST"), Serial: os.Getenv("AGENT_SERIAL"), USBDir: os.Getenv("AGENT_USBDIR"), User: os.Getenv("AGENT_USER")}
	_ = os.MkdirAll(p.Dir, 0700)
	if os.Getenv("AGENT_FAST") != "" {
		unit = 10 * time.Second
		usbQuiet = time.Second
	} // 1 "minute" = 10 seconds in tests (server allows 6 online signals a minute)
	a := NewAgent(p)
	if err := a.Init(); err != nil {
		fmt.Println("init:", err)
		os.Exit(2)
	}
	fmt.Println("enrolled", a.st.AgentID)
	go func() { c := make(chan os.Signal, 1); signal.Notify(c, os.Interrupt); <-c; a.Stop() }()
	if d := os.Getenv("AGENT_SECONDS"); d != "" {
		var n int
		fmt.Sscan(d, &n)
		go func() { time.Sleep(time.Duration(n) * time.Second); a.Stop() }()
	}
	a.Run()
	for _, l := range p.Logs {
		fmt.Println(l)
	}
	fmt.Printf("notified=%d applied=%d uninstalled=%v usbwaiting=%d\n", len(p.Notified), len(p.Applied), p.Uninstalled, a.usb.Waiting())
}
