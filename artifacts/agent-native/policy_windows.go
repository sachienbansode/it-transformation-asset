//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func setDW(path, name string, v uint32) error {
	k, _, err := registry.CreateKey(registry.LOCAL_MACHINE, path, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	return k.SetDWordValue(name, v)
}

// writeList replaces a browser policy list (values "1", "2", ...)
func writeList(path string, items []string) error {
	_ = registry.DeleteKey(registry.LOCAL_MACHINE, path)
	if len(items) == 0 {
		return nil
	}
	k, _, err := registry.CreateKey(registry.LOCAL_MACHINE, path, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	for i, it := range items {
		if err := k.SetStringValue(fmt.Sprint(i+1), it); err != nil {
			return err
		}
	}
	return nil
}

const usbRoot = `SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices`
const usbDisk = usbRoot + `\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}`

func setUSB(mode string) error {
	switch mode {
	case "block":
		if err := setDW(usbRoot, "Deny_All", 1); err != nil {
			return err
		}
		return setDW(usbDisk, "Deny_Write", 1)
	case "readonly":
		if err := setDW(usbRoot, "Deny_All", 0); err != nil {
			return err
		}
		if err := setDW(usbDisk, "Deny_Write", 1); err != nil {
			return err
		}
		return setDW(usbDisk, "Deny_Read", 0)
	case "allow":
		if err := setDW(usbRoot, "Deny_All", 0); err != nil {
			return err
		}
		if err := setDW(usbDisk, "Deny_Write", 0); err != nil {
			return err
		}
		return setDW(usbDisk, "Deny_Read", 0)
	}
	return fmt.Errorf("unknown USB mode %q", mode)
}

func res(err error) string {
	if err != nil {
		return "error: " + err.Error()
	}
	return "ok"
}

func (p *WinPlatform) ApplyPolicy(e *Enforce) map[string]string {
	r := map[string]string{}
	if e.ScreenLockSecs >= 60 {
		r["screenLockMins"] = res(setDW(`SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`, "InactivityTimeoutSecs", uint32(e.ScreenLockSecs)))
	}
	if e.USB != "" {
		r["usb"] = res(setUSB(e.USB))
	}
	if e.RDP != "" {
		v := uint32(0)
		if e.RDP == "off" {
			v = 1
		}
		r["rdp"] = res(setDW(`SYSTEM\CurrentControlSet\Control\Terminal Server`, "fDenyTSConnections", v))
	}
	if e.Guest == "off" {
		r["guest"] = res(disableGuest())
	}
	if e.Autorun == "off" {
		r["autorun"] = res(setDW(`SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer`, "NoDriveTypeAutoRun", 255))
	}
	if e.Firewall == "on" {
		r["firewall"] = res(firewallOn())
	}
	{
		var block, allow []string
		if e.Web != nil {
			block, allow = e.Web.Block, e.Web.Allow
		}
		var err error
		for _, b := range []string{`SOFTWARE\Policies\Google\Chrome`, `SOFTWARE\Policies\Microsoft\Edge`} {
			if e1 := writeList(b+`\URLBlocklist`, block); e1 != nil {
				err = e1
			}
			if e1 := writeList(b+`\URLAllowlist`, allow); e1 != nil {
				err = e1
			}
		}
		ff := `SOFTWARE\Policies\Mozilla\Firefox\WebsiteFilter`
		toPat := func(l []string) []string {
			o := []string{}
			for _, d := range l {
				o = append(o, "*://*."+d+"/*", "*://"+d+"/*")
			}
			return o
		}
		if e1 := writeList(ff+`\Block`, toPat(block)); e1 != nil {
			err = e1
		}
		if e1 := writeList(ff+`\Exceptions`, toPat(allow)); e1 != nil {
			err = e1
		}
		if e.Web != nil {
			r["web"] = res(err)
		}
	}
	return r
}

// temporary USB access: put USB back to the policy value at the end time, even when IT Hub cannot be reached
func (p *WinPlatform) RevertUSBIfDue(st *State) bool {
	if st.USBUntil == "" {
		return false
	}
	t, err := time.Parse(time.RFC3339, st.USBUntil)
	if err != nil || time.Now().Before(t) {
		return false
	}
	mode := st.USBAfter
	if mode == "" {
		mode = "block"
	}
	if err := setUSB(mode); err != nil {
		p.Log("Could not end temporary USB access: %v", err)
		return false
	}
	p.Log("Temporary USB access ended at %s — USB back to %s", st.USBUntil, mode)
	st.USBUntil, st.USBAfter, st.PolicyHash = "", "", "" // re-apply the policy at the next report
	return true
}

// firewall: only call netsh when a profile is actually off (no process start in the normal case)
func firewallOn() error {
	off := false
	for _, key := range []string{"DomainProfile", "StandardProfile", "PublicProfile"} {
		if v, ok := regDW(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\`+key, "EnableFirewall"); !ok || v != 1 {
			off = true
		}
	}
	if !off {
		return nil
	}
	out, err := hidden(exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "netsh.exe"), "advfirewall", "set", "allprofiles", "state", "on")).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// Guest account = the local account whose SID ends in -501 (its name differs by language)
var (
	netapi32           = windows.NewLazySystemDLL("netapi32.dll")
	procNetUserGetInfo = netapi32.NewProc("NetUserGetInfo")
	procNetUserSetInfo = netapi32.NewProc("NetUserSetInfo")
	procNetBufferFree  = netapi32.NewProc("NetApiBufferFree")
)

type userInfo1008 struct{ Flags uint32 }

const ufAccountDisable = 0x0002

func guestName() (string, error) {
	host, _ := os.Hostname()
	sid, _, _, err := windows.LookupSID("", host)
	if err != nil {
		return "", err
	}
	gs, err := windows.StringToSid(sid.String() + "-501")
	if err != nil {
		return "", err
	}
	name, _, _, err := gs.LookupAccount("")
	return name, err
}

func guestEnabled() (bool, bool) {
	name, err := guestName()
	if err != nil {
		return false, false
	}
	n, _ := windows.UTF16PtrFromString(name)
	var buf *byte
	if r, _, _ := procNetUserGetInfo.Call(0, uintptr(unsafe.Pointer(n)), 1008, uintptr(unsafe.Pointer(&buf))); r != 0 || buf == nil {
		return false, false
	}
	defer procNetBufferFree.Call(uintptr(unsafe.Pointer(buf)))
	f := (*userInfo1008)(unsafe.Pointer(buf)).Flags
	return f&ufAccountDisable == 0, true
}

func disableGuest() error {
	name, err := guestName()
	if err != nil {
		return err
	}
	n, _ := windows.UTF16PtrFromString(name)
	var buf *byte
	if r, _, _ := procNetUserGetInfo.Call(0, uintptr(unsafe.Pointer(n)), 1008, uintptr(unsafe.Pointer(&buf))); r != 0 || buf == nil {
		return fmt.Errorf("NetUserGetInfo %d", r)
	}
	info := *(*userInfo1008)(unsafe.Pointer(buf))
	procNetBufferFree.Call(uintptr(unsafe.Pointer(buf)))
	if info.Flags&ufAccountDisable != 0 {
		return nil
	}
	info.Flags |= ufAccountDisable
	if r, _, _ := procNetUserSetInfo.Call(0, uintptr(unsafe.Pointer(n)), 1008, uintptr(unsafe.Pointer(&info)), 0); r != 0 {
		return fmt.Errorf("NetUserSetInfo %d", r)
	}
	return nil
}
