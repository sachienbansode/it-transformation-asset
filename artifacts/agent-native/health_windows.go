//go:build windows

package main

import (
	"fmt"
	"math"
	"net"
	"os"
	"strings"
	"time"
	"unsafe"

	"github.com/yusufpapurcu/wmi"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

type w32OS struct {
	Caption, Version, BuildNumber, OSArchitecture string
	ProductType                                   uint32
	TotalVisibleMemorySize, FreePhysicalMemory    uint64
	LastBootUpTime, InstallDate                   time.Time
}
type w32CS struct {
	Manufacturer, Model, UserName string
	NumberOfLogicalProcessors     uint32
}
type w32BIOS struct{ SerialNumber string }
type w32CPU struct {
	Name          string
	NumberOfCores uint32
	LoadPercentage *uint16
}
type w32Disk struct {
	DeviceID        string
	Size, FreeSpace *uint64
}
type w32Battery struct {
	EstimatedChargeRemaining *uint16
	BatteryStatus            *uint16
}
type avProduct struct {
	DisplayName  string
	ProductState uint32
}
type w32QFE struct{ HotFixID, InstalledOn string }
type encVol struct {
	DriveLetter      *string
	ProtectionStatus *uint32
	ConversionStatus *uint32
}

func round1(f float64) float64 { return math.Round(f*10) / 10 }

func q[T any](query string, ns ...string) []T {
	var out []T
	var err error
	if len(ns) > 0 {
		err = wmi.QueryNamespace(query, &out, ns[0])
	} else {
		err = wmi.Query(query, &out)
	}
	if err != nil {
		return nil
	}
	return out
}

func regDW(root registry.Key, path, name string) (uint64, bool) {
	k, err := registry.OpenKey(root, path, registry.QUERY_VALUE)
	if err != nil {
		return 0, false
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue(name)
	return v, err == nil
}
func regStr(root registry.Key, path, name string) string {
	k, err := registry.OpenKey(root, path, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer k.Close()
	v, _, _ := k.GetStringValue(name)
	return v
}

func (p *WinPlatform) EnrolInfo() map[string]any {
	o := q[w32OS]("SELECT Caption, Version, BuildNumber, OSArchitecture, ProductType, TotalVisibleMemorySize, FreePhysicalMemory, LastBootUpTime, InstallDate FROM Win32_OperatingSystem")
	cs := q[w32CS]("SELECT Manufacturer, Model, UserName, NumberOfLogicalProcessors FROM Win32_ComputerSystem")
	b := q[w32BIOS]("SELECT SerialNumber FROM Win32_BIOS")
	host, _ := os.Hostname()
	m := map[string]any{"hostname": strings.ToUpper(host), "platform": "Workstation"}
	if len(o) > 0 {
		m["osName"], m["osVersion"] = o[0].Caption, o[0].Version
		if o[0].ProductType != 1 {
			m["platform"] = "Server"
		}
	}
	if len(cs) > 0 {
		m["manufacturer"], m["model"] = strings.TrimSpace(cs[0].Manufacturer), strings.TrimSpace(cs[0].Model)
	}
	if len(b) > 0 {
		m["serial"] = strings.TrimSpace(b[0].SerialNumber)
	}
	return m
}

var procGetProcessMemoryInfo = windows.NewLazySystemDLL("psapi.dll").NewProc("GetProcessMemoryInfo")

type pmc struct {
	CB                         uint32
	PageFaultCount             uint32
	PeakWorkingSetSize         uintptr
	WorkingSetSize             uintptr
	QuotaPeakPagedPoolUsage    uintptr
	QuotaPagedPoolUsage        uintptr
	QuotaPeakNonPagedPoolUsage uintptr
	QuotaNonPagedPoolUsage     uintptr
	PagefileUsage              uintptr
	PeakPagefileUsage          uintptr
}

func selfUse(mark *CPUMark) map[string]any {
	h := windows.CurrentProcess()
	var c, e, k, u windows.Filetime
	cpu := 0.0
	if windows.GetProcessTimes(h, &c, &e, &k, &u) == nil {
		cpu = float64(int64(k.HighDateTime)<<32|int64(k.LowDateTime)+int64(u.HighDateTime)<<32|int64(u.LowDateTime)) / 1e7
	}
	var m pmc
	m.CB = uint32(unsafe.Sizeof(m))
	procGetProcessMemoryInfo.Call(uintptr(h), uintptr(unsafe.Pointer(&m)), uintptr(m.CB))
	out := map[string]any{"memMb": round1(float64(m.WorkingSetSize) / 1048576), "peakMemMb": round1(float64(m.PeakWorkingSetSize) / 1048576), "cpuSecTotal": round1(cpu)}
	if !mark.At.IsZero() {
		el := time.Since(mark.At).Seconds()
		d := cpu - mark.CPUSec
		out["runCpuSec"] = round1(d)
		if el > 0 {
			out["avgCpuPct"] = math.Round(100*d/el/float64(maxInt(1, int(numCPU())))*100) / 100
		}
	} else {
		out["runCpuSec"] = round1(cpu)
	}
	out["runMemMb"] = round1(float64(m.WorkingSetSize) / 1048576)
	out["monitorMemMb"], out["monitorCpuPct"] = 0, 0 // no separate monitor process in the native agent
	mark.At, mark.CPUSec = time.Now(), cpu
	return out
}
func maxInt(a, b int) int { if a > b { return a }; return b }
func numCPU() uint32 {
	cs := q[w32CS]("SELECT NumberOfLogicalProcessors FROM Win32_ComputerSystem")
	if len(cs) > 0 && cs[0].NumberOfLogicalProcessors > 0 {
		return cs[0].NumberOfLogicalProcessors
	}
	return 1
}

func (p *WinPlatform) Health(mark *CPUMark) map[string]any {
	start := time.Now()
	h := map[string]any{}
	host, _ := os.Hostname()
	h["hostname"] = strings.ToUpper(host)
	o := q[w32OS]("SELECT Caption, Version, BuildNumber, OSArchitecture, ProductType, TotalVisibleMemorySize, FreePhysicalMemory, LastBootUpTime, InstallDate FROM Win32_OperatingSystem")
	cs := q[w32CS]("SELECT Manufacturer, Model, UserName, NumberOfLogicalProcessors FROM Win32_ComputerSystem")
	if b := q[w32BIOS]("SELECT SerialNumber FROM Win32_BIOS"); len(b) > 0 {
		h["serial"] = strings.TrimSpace(b[0].SerialNumber)
	}
	isServer := false
	if len(cs) > 0 {
		h["manufacturer"], h["model"], h["user"] = strings.TrimSpace(cs[0].Manufacturer), strings.TrimSpace(cs[0].Model), cs[0].UserName
	}
	cv := `SOFTWARE\Microsoft\Windows NT\CurrentVersion`
	if len(o) > 0 {
		isServer = o[0].ProductType != 1
		ubr, _ := regDW(registry.LOCAL_MACHINE, cv, "UBR")
		h["os"] = map[string]any{"name": o[0].Caption, "version": o[0].Version, "build": o[0].BuildNumber, "ubr": ubr, "displayVersion": regStr(registry.LOCAL_MACHINE, cv, "DisplayVersion"),
			"edition": regStr(registry.LOCAL_MACHINE, cv, "EditionID"), "arch": o[0].OSArchitecture, "installDate": o[0].InstallDate.Format("2006-01-02"), "lastBoot": o[0].LastBootUpTime.UTC().Format(time.RFC3339)}
		h["uptimeHours"] = round1(time.Since(o[0].LastBootUpTime).Hours())
		if o[0].TotalVisibleMemorySize > 0 {
			t := float64(o[0].TotalVisibleMemorySize)
			h["mem"] = map[string]any{"totalGb": round1(t / 1048576), "usedPct": round1((t - float64(o[0].FreePhysicalMemory)) * 100 / t)}
		}
	}
	h["platform"] = map[bool]string{true: "Server", false: "Workstation"}[isServer]
	if cpus := q[w32CPU]("SELECT Name, NumberOfCores, LoadPercentage FROM Win32_Processor"); len(cpus) > 0 {
		cores, load, n := uint32(0), 0.0, 0
		for _, c := range cpus {
			cores += c.NumberOfCores
			if c.LoadPercentage != nil {
				load += float64(*c.LoadPercentage)
				n++
			}
		}
		cpu := map[string]any{"name": strings.TrimSpace(cpus[0].Name), "cores": cores}
		if n > 0 {
			cpu["pct"] = round1(load / float64(n))
		}
		h["cpu"] = cpu
	}
	disks := []map[string]any{}
	for _, d := range q[w32Disk]("SELECT DeviceID, Size, FreeSpace FROM Win32_LogicalDisk WHERE DriveType=3") {
		if d.Size == nil || d.FreeSpace == nil || *d.Size == 0 {
			continue
		}
		disks = append(disks, map[string]any{"drive": d.DeviceID, "sizeGb": round1(float64(*d.Size) / 1073741824), "freeGb": round1(float64(*d.FreeSpace) / 1073741824), "freePct": round1(float64(*d.FreeSpace) * 100 / float64(*d.Size))})
	}
	h["disks"] = disks
	if bs := q[w32Battery]("SELECT EstimatedChargeRemaining, BatteryStatus FROM Win32_Battery"); len(bs) > 0 {
		bat := map[string]any{"present": true}
		if bs[0].EstimatedChargeRemaining != nil {
			bat["chargePct"] = *bs[0].EstimatedChargeRemaining
		}
		if bs[0].BatteryStatus != nil {
			s := *bs[0].BatteryStatus
			bat["onPower"] = s == 2 || s >= 6 && s <= 9
		}
		type bsd struct{ DesignedCapacity uint32 }
		type bfc struct{ FullChargedCapacity uint32 }
		if d := q[bsd]("SELECT DesignedCapacity FROM BatteryStaticData", `root\wmi`); len(d) > 0 && d[0].DesignedCapacity > 0 {
			if f := q[bfc]("SELECT FullChargedCapacity FROM BatteryFullChargedCapacity", `root\wmi`); len(f) > 0 {
				bat["designMwh"], bat["fullMwh"] = d[0].DesignedCapacity, f[0].FullChargedCapacity
				bat["healthPct"] = math.Min(100, round1(float64(f[0].FullChargedCapacity)*100/float64(d[0].DesignedCapacity)))
			}
		}
		h["battery"] = bat
	}
	// security
	av := []map[string]any{}
	if !isServer {
		for _, a := range q[avProduct]("SELECT DisplayName, ProductState FROM AntiVirusProduct", `root\SecurityCenter2`) {
			hx := fmt.Sprintf("%06X", a.ProductState)
			av = append(av, map[string]any{"name": a.DisplayName, "enabled": hx[2:4] == "10" || hx[2:4] == "11", "upToDate": hx[4:6] == "00"})
		}
	} else {
		type mpStatus struct {
			AntivirusEnabled      bool
			AntivirusSignatureAge uint32
		}
		if m := q[mpStatus]("SELECT AntivirusEnabled, AntivirusSignatureAge FROM MSFT_MpComputerStatus", `root\Microsoft\Windows\Defender`); len(m) > 0 {
			av = append(av, map[string]any{"name": "Microsoft Defender", "enabled": m[0].AntivirusEnabled, "upToDate": m[0].AntivirusSignatureAge <= 3})
		}
	}
	bl := []map[string]any{}
	for _, v := range q[encVol]("SELECT DriveLetter, ProtectionStatus, ConversionStatus FROM Win32_EncryptableVolume", `root\CIMV2\Security\MicrosoftVolumeEncryption`) {
		if v.DriveLetter == nil {
			continue
		}
		st, en := "Unknown", "Unknown"
		if v.ProtectionStatus != nil {
			st = map[uint32]string{0: "Off", 1: "On", 2: "Unknown"}[*v.ProtectionStatus]
		}
		if v.ConversionStatus != nil {
			en = map[uint32]string{0: "FullyDecrypted", 1: "FullyEncrypted", 2: "EncryptionInProgress", 3: "DecryptionInProgress", 4: "EncryptionPaused", 5: "DecryptionPaused"}[*v.ConversionStatus]
		}
		bl = append(bl, map[string]any{"drive": *v.DriveLetter, "status": st, "encryption": en})
	}
	fw := map[string]any{}
	for name, key := range map[string]string{"domain": "DomainProfile", "private": "StandardProfile", "public": "PublicProfile"} {
		v, ok := regDW(registry.LOCAL_MACHINE, `SOFTWARE\Policies\Microsoft\WindowsFirewall\`+key, "EnableFirewall")
		if !ok {
			v, ok = regDW(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\`+key, "EnableFirewall")
		}
		if ok {
			fw[name] = v == 1
		}
	}
	h["security"] = map[string]any{"av": av, "bitlocker": bl, "firewall": fw}
	// updates: newest hotfix date (Windows Update history needs COM; the hotfix list is enough for the server rules)
	last := ""
	for _, f := range q[w32QFE]("SELECT HotFixID, InstalledOn FROM Win32_QuickFixEngineering") {
		for _, layout := range []string{"1/2/2006", "01/02/2006", "2006-01-02", "02-01-2006"} {
			if t, err := time.Parse(layout, strings.TrimSpace(f.InstalledOn)); err == nil {
				if s := t.Format("2006-01-02"); s > last {
					last = s
				}
				break
			}
		}
	}
	_, rb1 := regDW(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired`, "")
	k1, e1 := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired`, registry.QUERY_VALUE)
	k2, e2 := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending`, registry.QUERY_VALUE)
	if e1 == nil {
		k1.Close()
	}
	if e2 == nil {
		k2.Close()
	}
	_ = rb1
	pat := map[string]any{"pendingReboot": e1 == nil || e2 == nil}
	if last != "" {
		pat["lastInstalled"] = last
	}
	h["patches"] = pat
	// access (same keys the device policy sets)
	usb := "Allowed"
	if v, ok := regDW(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\USBSTOR`, "Start"); ok && v == 4 {
		usb = "Blocked"
	}
	if v, ok := regDW(registry.LOCAL_MACHINE, `SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices`, "Deny_All"); ok && v == 1 {
		usb = "Blocked"
	} else if v, ok := regDW(registry.LOCAL_MACHINE, `SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}`, "Deny_Write"); ok && v == 1 && usb != "Blocked" {
		usb = "Read only"
	}
	acc := map[string]any{"usbStorage": usb}
	if v, ok := regDW(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Control\Terminal Server`, "fDenyTSConnections"); ok {
		acc["rdpEnabled"] = v == 0
	}
	if v, ok := regDW(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer`, "NoDriveTypeAutoRun"); ok {
		acc["autorunOff"] = v >= 255
	}
	if v, ok := regDW(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`, "EnableLUA"); ok {
		acc["uac"] = v == 1
	}
	if v, ok := regDW(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`, "InactivityTimeoutSecs"); ok && v > 0 {
		acc["screenLockSecs"] = v
	}
	if g, ok := guestEnabled(); ok {
		acc["guestEnabled"] = g
	}
	h["access"] = acc
	// network: first non-loopback IPv4
	if ifs, err := net.Interfaces(); err == nil {
		for _, i := range ifs {
			if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 {
				continue
			}
			addrs, _ := i.Addrs()
			for _, a := range addrs {
				if ipn, ok := a.(*net.IPNet); ok && ipn.IP.To4() != nil && !ipn.IP.IsLinkLocalUnicast() {
					h["network"] = map[string]any{"ip": ipn.IP.String()}
					break
				}
			}
			if h["network"] != nil {
				break
			}
		}
	}
	self := selfUse(mark)
	self["runSec"] = round1(time.Since(start).Seconds())
	h["agent"] = map[string]any{"version": Version, "kind": "native", "service": "NIYTRIAgent", "self": self, "installedAt": ""}
	return h
}
