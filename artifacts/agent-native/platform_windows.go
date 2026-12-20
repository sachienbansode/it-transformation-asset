//go:build windows

package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const regKey = `SOFTWARE\NIYTRI\Agent`

type WinPlatform struct {
	dir string
	mu  sync.Mutex
}

func NewWinPlatform() *WinPlatform {
	d := filepath.Join(os.Getenv("ProgramData"), "NIYTRI", "Agent")
	_ = os.MkdirAll(d, 0700)
	// SYSTEM and Administrators full; users read (they read inbox.json and status); nobody else
	setDACL(d, "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FRFX;;;BU)")
	return &WinPlatform{dir: d}
}

func setDACL(path, sddl string) {
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil {
		return
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		return
	}
	_ = windows.SetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, dacl, nil)
}

func (p *WinPlatform) DataDir() string { return p.dir }

func (p *WinPlatform) Log(f string, a ...any) {
	p.mu.Lock()
	defer p.mu.Unlock()
	fn := filepath.Join(p.dir, "agent.log")
	if st, err := os.Stat(fn); err == nil && st.Size() > 2<<20 {
		_ = os.Rename(fn, fn+".1")
	}
	fh, err := os.OpenFile(fn, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return
	}
	defer fh.Close()
	fmt.Fprintf(fh, "%s %s\r\n", time.Now().Format("2006-01-02 15:04:05"), fmt.Sprintf(f, a...))
}

func (p *WinPlatform) ReadConfig() (string, string) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, regKey, registry.QUERY_VALUE)
	if err != nil {
		return "", ""
	}
	defer k.Close()
	u, _, _ := k.GetStringValue("ServerUrl")
	c, _, _ := k.GetStringValue("InstallKey")
	return strings.TrimSpace(u), strings.TrimSpace(c)
}

func (p *WinPlatform) ClearInstallKey() {
	if k, err := registry.OpenKey(registry.LOCAL_MACHINE, regKey, registry.SET_VALUE); err == nil {
		_ = k.DeleteValue("InstallKey")
		k.Close()
	}
}

// token: DPAPI, machine scope; file readable by SYSTEM and Administrators only
func protect(b []byte) ([]byte, error) {
	in := windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
	var out windows.DataBlob
	if err := windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_LOCAL_MACHINE|windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}
func unprotect(b []byte) ([]byte, error) {
	if len(b) == 0 {
		return nil, fmt.Errorf("empty")
	}
	in := windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
	var out windows.DataBlob
	if err := windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out); err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}

func (p *WinPlatform) tokenFile() string { return filepath.Join(p.dir, "token.dat") }
func (p *WinPlatform) LoadToken() (string, error) {
	b, err := os.ReadFile(p.tokenFile())
	if err != nil {
		return "", err
	}
	t, err := unprotect(b)
	return string(t), err
}
func (p *WinPlatform) SaveToken(t string) error {
	b, err := protect([]byte(t))
	if err != nil {
		return err
	}
	tmp := p.tokenFile() + ".new"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	setDACL(tmp, "D:PAI(A;;FA;;;SY)(A;;FA;;;BA)")
	return os.Rename(tmp, p.tokenFile())
}

// The PowerShell agent 1.x keeps url / deviceId in config.json and the DPAPI-protected token in secret.json
func (p *WinPlatform) MigrateOld() (string, string, string, bool) {
	root := filepath.Join(os.Getenv("ProgramData"), "ITHubAgent")
	var cfg struct {
		URL      string `json:"url"`
		DeviceID string `json:"deviceId"`
	}
	var sec struct {
		TokenProtected string `json:"tokenProtected"`
	}
	if b, err := os.ReadFile(filepath.Join(root, "config.json")); err != nil || json.Unmarshal(trimBOM(b), &cfg) != nil {
		return "", "", "", false
	}
	if b, err := os.ReadFile(filepath.Join(root, "secret.json")); err != nil || json.Unmarshal(trimBOM(b), &sec) != nil {
		return "", "", "", false
	}
	raw, err := base64.StdEncoding.DecodeString(sec.TokenProtected)
	if err != nil {
		return "", "", "", false
	}
	tok, err := unprotect(raw)
	if err != nil || len(tok) != 64 {
		return "", "", "", false
	}
	return strings.TrimRight(cfg.URL, "/"), string(tok), cfg.DeviceID, cfg.DeviceID != ""
}
func trimBOM(b []byte) []byte { return []byte(strings.TrimPrefix(string(b), "\ufeff")) }

// stop the PowerShell agent: its scheduled tasks and Apps & features entry (files stay for reference)
func (p *WinPlatform) RemoveOld() {
	for _, t := range []string{"IT Hub Agent", "IT Hub Agent Pulse", "IT Hub Agent Usage"} {
		_ = hidden(exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "schtasks.exe"), "/Delete", "/TN", t, "/F")).Run()
	}
	_ = registry.DeleteKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\ITHubAgent`)
	p.Log("PowerShell agent tasks removed")
}

func hidden(c *exec.Cmd) *exec.Cmd {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	return c
}

func (p *WinPlatform) LoadState() (State, error) {
	var s State
	b, err := os.ReadFile(filepath.Join(p.dir, "state.json"))
	if err == nil {
		err = json.Unmarshal(b, &s)
	}
	return s, err
}
func (p *WinPlatform) SaveState(s State) error {
	b, _ := json.MarshalIndent(s, "", " ")
	return os.WriteFile(filepath.Join(p.dir, "state.json"), b, 0600)
}

// Uninstall the MSI (product code written by the MSI); runs detached so it survives the service stopping
func (p *WinPlatform) Uninstall() error {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, regKey, registry.QUERY_VALUE)
	if err != nil {
		return err
	}
	code, _, err := k.GetStringValue("ProductCode")
	k.Close()
	if err != nil || code == "" {
		return fmt.Errorf("product code not found")
	}
	cmd := hidden(exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "msiexec.exe"), "/x", code, "/qn", "REMOVEDBYAGENT=1", "/l*v", filepath.Join(os.Getenv("SystemRoot"), "Temp", "niytri-agent-uninstall.log")))
	cmd.SysProcAttr.CreationFlags |= 0x00000008 | 0x00000200 // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
	return cmd.Start()
}
