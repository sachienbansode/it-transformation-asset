//go:build windows

package main

// 2.1.0 (ITH-258) USB file activity on Windows.
//  • Every 3 s: which drive letters are USB (removable, or a fixed disk on the USB bus — external hard disks).
//  • For each: ReadDirectoryChangesW on the whole drive (overlapped, so it can be cancelled), names + sizes + writes.
//  • Ejecting is never blocked: each watched drive is registered for device notifications on a hidden message window;
//    on "query remove" the handle is closed at once, inside the notification, so Windows can eject the drive.
//  • No driver, no hooks into other programs, no file contents read.

import (
	"fmt"
	"runtime"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32                    = windows.NewLazySystemDLL("user32.dll")
	procRegisterClassExW      = user32.NewProc("RegisterClassExW")
	procCreateWindowExW       = user32.NewProc("CreateWindowExW")
	procDefWindowProcW        = user32.NewProc("DefWindowProcW")
	procGetMessageW           = user32.NewProc("GetMessageW")
	procTranslateMessage      = user32.NewProc("TranslateMessage")
	procDispatchMessageW      = user32.NewProc("DispatchMessageW")
	procPostMessageW          = user32.NewProc("PostMessageW")
	procRegisterDeviceNotif   = user32.NewProc("RegisterDeviceNotificationW")
	procUnregisterDeviceNotif = user32.NewProc("UnregisterDeviceNotification")
	procWTSQuerySessionInfo   = windows.NewLazySystemDLL("wtsapi32.dll").NewProc("WTSQuerySessionInformationW")
	procWTSFreeMemory         = windows.NewLazySystemDLL("wtsapi32.dll").NewProc("WTSFreeMemory")
)

const (
	wmDeviceChange        = 0x0219
	wmApp                 = 0x8000
	dbtDevTypHandle       = 6
	dbtQueryRemove        = 0x8001
	dbtRemovePending      = 0x8003
	dbtRemoveComplete     = 0x8004
	ioctlStorageQueryProp = 0x2D1400
	busTypeUsb            = 7
	fileListDirectory     = 0x0001
	notifyMask            = windows.FILE_NOTIFY_CHANGE_FILE_NAME | windows.FILE_NOTIFY_CHANGE_SIZE | windows.FILE_NOTIFY_CHANGE_LAST_WRITE
)

type devBroadcastHandle struct {
	Size       uint32
	DeviceType uint32
	Reserved   uint32
	Handle     windows.Handle
	HDevNotify uintptr
	EventGuid  windows.GUID
	NameOffset int32
	Data       [1]byte
}

type wndClassEx struct {
	Size       uint32
	Style      uint32
	WndProc    uintptr
	ClsExtra   int32
	WndExtra   int32
	Instance   windows.Handle
	Icon       windows.Handle
	Cursor     windows.Handle
	Background windows.Handle
	MenuName   *uint16
	ClassName  *uint16
	IconSm     windows.Handle
}

type winMsg struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      struct{ X, Y int32 }
}

type usbWatch struct {
	letter string
	h      windows.Handle
	notif  uintptr
	mu     sync.Mutex
	closed bool
	done   chan struct{}
}

func (w *usbWatch) close() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		return
	}
	w.closed = true
	if w.notif != 0 {
		procUnregisterDeviceNotif.Call(w.notif)
		w.notif = 0
	}
	_ = windows.CancelIoEx(w.h, nil)
	_ = windows.CloseHandle(w.h)
}

var (
	usbMu       sync.Mutex
	usbByHandle = map[windows.Handle]*usbWatch{}
	usbEjecting = map[string]time.Time{}
	usbHwnd     uintptr
)

// hidden message-only window that receives "the user wants to eject this drive"
func usbWindow(ready chan<- uintptr) {
	runtime.LockOSThread()
	cls, _ := windows.UTF16PtrFromString("NIYTRIAgentUSB")
	proc := windows.NewCallback(func(hwnd, msg, wp, lp uintptr) uintptr {
		if msg == wmDeviceChange && lp != 0 && (wp == dbtQueryRemove || wp == dbtRemovePending || wp == dbtRemoveComplete) {
			b := (*devBroadcastHandle)(unsafe.Pointer(lp))
			if b.DeviceType == dbtDevTypHandle {
				usbMu.Lock()
				w := usbByHandle[b.Handle]
				if w != nil {
					delete(usbByHandle, b.Handle)
					usbEjecting[w.letter] = time.Now()
				}
				usbMu.Unlock()
				if w != nil {
					w.close() // release the drive now so the eject succeeds
				}
			}
			return 1
		}
		if msg == wmApp+1 { // register a new watch from this thread
			usbMu.Lock()
			w := usbByHandle[windows.Handle(lp)]
			usbMu.Unlock()
			if w == nil {
				return 0
			}
			f := devBroadcastHandle{DeviceType: dbtDevTypHandle, Handle: w.h}
			f.Size = uint32(unsafe.Sizeof(f))
			n, _, _ := procRegisterDeviceNotif.Call(hwnd, uintptr(unsafe.Pointer(&f)), 0)
			w.mu.Lock()
			if !w.closed {
				w.notif = n
			}
			w.mu.Unlock()
			return 0
		}
		r, _, _ := procDefWindowProcW.Call(hwnd, msg, wp, lp)
		return r
	})
	wc := wndClassEx{WndProc: proc, ClassName: cls}
	wc.Size = uint32(unsafe.Sizeof(wc))
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
	hwnd, _, _ := procCreateWindowExW.Call(0, uintptr(unsafe.Pointer(cls)), 0, 0, 0, 0, 0, 0, ^uintptr(2) /* HWND_MESSAGE */, 0, 0, 0)
	ready <- hwnd
	if hwnd == 0 {
		return
	}
	var m winMsg
	for {
		r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			return
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
}

// storage descriptor of the disk behind a drive letter: bus type, model, serial
func usbDescriptor(letter string) (bus uint32, model, serial string, ok bool) {
	p, _ := windows.UTF16PtrFromString(`\\.\` + letter)
	h, err := windows.CreateFile(p, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		return 0, "", "", false
	}
	defer windows.CloseHandle(h)
	q := [3]uint32{0, 0, 0} // StorageDeviceProperty, PropertyStandardQuery
	buf := make([]byte, 1024)
	var n uint32
	if err := windows.DeviceIoControl(h, ioctlStorageQueryProp, (*byte)(unsafe.Pointer(&q[0])), 12, &buf[0], uint32(len(buf)), &n, nil); err != nil || n < 32 {
		return 0, "", "", false
	}
	u32 := func(o int) uint32 { return *(*uint32)(unsafe.Pointer(&buf[o])) }
	cstr := func(o uint32) string {
		if o == 0 || int(o) >= int(n) {
			return ""
		}
		e := int(o)
		for e < int(n) && buf[e] != 0 {
			e++
		}
		return strings.TrimSpace(string(buf[o:e]))
	}
	model = strings.TrimSpace(cstr(u32(12)) + " " + cstr(u32(16)))
	return u32(28), model, cstr(u32(24)), true
}

func usbDriveInfo(letter string) (USBDrive, bool) {
	root, _ := windows.UTF16PtrFromString(letter + `\`)
	t := windows.GetDriveType(root)
	if t != windows.DRIVE_REMOVABLE && t != windows.DRIVE_FIXED {
		return USBDrive{}, false
	}
	bus, model, serial, ok := usbDescriptor(letter)
	if t == windows.DRIVE_FIXED && (!ok || bus != busTypeUsb) {
		return USBDrive{}, false // internal disk
	}
	// removable drives on any bus count (USB sticks, SD / card readers)
	d := USBDrive{Letter: letter, Model: model, DevSerial: serial}
	lbl := make([]uint16, 261)
	var vs uint32
	if windows.GetVolumeInformation(root, &lbl[0], uint32(len(lbl)), &vs, nil, nil, nil, 0) == nil {
		d.Label = windows.UTF16ToString(lbl)
		d.VolSerial = fmt.Sprintf("%04X-%04X", vs>>16, vs&0xFFFF)
	} else {
		return USBDrive{}, false // no media in the slot
	}
	return d, true
}

func (p *WinPlatform) WatchUSB(stop <-chan struct{}, emit func(RawUSB)) {
	usbMu.Lock()
	if usbHwnd == 0 {
		ready := make(chan uintptr)
		go usbWindow(ready)
		usbHwnd = <-ready
	}
	hwnd := usbHwnd
	usbMu.Unlock()
	sys := strings.ToUpper(strings.TrimSuffix(windowsDrive(), `\`))
	watches := map[string]*usbWatch{}
	t := time.NewTicker(3 * time.Second)
	defer t.Stop()
	for {
		mask, _ := windows.GetLogicalDrives()
		for i := 2; i < 26; i++ { // C: .. Z:
			letter := string(rune('A'+i)) + ":"
			if mask&(1<<uint(i)) == 0 || letter == sys {
				continue
			}
			if w, ok := watches[letter]; ok {
				select {
				case <-w.done:
					delete(watches, letter)
				default:
					continue
				}
			}
			usbMu.Lock()
			ej, ejecting := usbEjecting[letter]
			usbMu.Unlock()
			if ejecting && time.Since(ej) < time.Minute {
				continue // being ejected: leave it alone
			}
			d, ok := usbDriveInfo(letter)
			if !ok {
				continue
			}
			if w := p.watchDrive(d, emit, hwnd); w != nil {
				watches[letter] = w
				p.Log("USB drive %s watched (%s, %s, serial %s)", letter, d.Label, d.Model, d.DevSerial)
			}
		}
		for l, w := range watches {
			if mask&(1<<uint(l[0]-'A')) == 0 {
				w.close()
				delete(watches, l)
			}
		}
		select {
		case <-stop:
			for _, w := range watches {
				usbMu.Lock()
				delete(usbByHandle, w.h)
				usbMu.Unlock()
				w.close()
			}
			return
		case <-t.C:
		}
	}
}

func windowsDrive() string {
	s, err := windows.GetWindowsDirectory()
	if err == nil && len(s) >= 2 {
		return s[:2]
	}
	return "C:"
}

func (p *WinPlatform) watchDrive(d USBDrive, emit func(RawUSB), hwnd uintptr) *usbWatch {
	root, _ := windows.UTF16PtrFromString(d.Letter + `\`)
	h, err := windows.CreateFile(root, fileListDirectory, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil,
		windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OVERLAPPED, 0)
	if err != nil {
		return nil
	}
	w := &usbWatch{letter: d.Letter, h: h, done: make(chan struct{})}
	usbMu.Lock()
	usbByHandle[h] = w
	usbMu.Unlock()
	if hwnd != 0 {
		procPostMessageW.Call(hwnd, wmApp+1, 0, uintptr(h))
	}
	go func() {
		defer close(w.done)
		ev, _ := windows.CreateEvent(nil, 1, 0, nil)
		defer windows.CloseHandle(ev)
		buf := make([]byte, 64*1024)
		oldName := ""
		for {
			ov := windows.Overlapped{HEvent: ev}
			var n uint32
			if err := windows.ReadDirectoryChanges(h, &buf[0], uint32(len(buf)), true, notifyMask, nil, &ov, 0); err != nil {
				return
			}
			if err := windows.GetOverlappedResult(h, &ov, &n, true); err != nil {
				return // cancelled (eject / stop) or the drive was pulled out
			}
			if n == 0 {
				continue // buffer overflow: changes were too many to list; keep watching
			}
			off := 0
			for {
				fi := (*windows.FileNotifyInformation)(unsafe.Pointer(&buf[off]))
				name := windows.UTF16ToString(unsafe.Slice(&fi.FileName, fi.FileNameLength/2))
				full := d.Letter + `\` + name
				switch fi.Action {
				case windows.FILE_ACTION_ADDED:
					emit(RawUSB{Action: "created", Path: full, Drive: d})
				case windows.FILE_ACTION_MODIFIED:
					emit(RawUSB{Action: "modified", Path: full, Drive: d})
				case windows.FILE_ACTION_REMOVED:
					emit(RawUSB{Action: "deleted", Path: full, Drive: d})
				case windows.FILE_ACTION_RENAMED_OLD_NAME:
					oldName = full
				case windows.FILE_ACTION_RENAMED_NEW_NAME:
					emit(RawUSB{Action: "renamed", Path: full, OldPath: oldName, Drive: d})
					oldName = ""
				}
				if fi.NextEntryOffset == 0 {
					break
				}
				off += int(fi.NextEntryOffset)
			}
		}
	}()
	return w
}

// Windows user signed in at the computer (console session)
func (p *WinPlatform) ConsoleUser() string {
	sid := windows.WTSGetActiveConsoleSessionId()
	if sid == 0xFFFFFFFF {
		return ""
	}
	get := func(class uintptr) string {
		var buf *uint16
		var n uint32
		r, _, _ := procWTSQuerySessionInfo.Call(0, uintptr(sid), class, uintptr(unsafe.Pointer(&buf)), uintptr(unsafe.Pointer(&n)))
		if r == 0 || buf == nil {
			return ""
		}
		defer procWTSFreeMemory.Call(uintptr(unsafe.Pointer(buf)))
		return windows.UTF16PtrToString(buf)
	}
	u := get(5) // WTSUserName
	if u == "" {
		return ""
	}
	if dom := get(7); dom != "" { // WTSDomainName
		return dom + `\` + u
	}
	return u
}
