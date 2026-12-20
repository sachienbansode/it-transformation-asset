//go:build windows

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"time"

	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

const serviceName = "NIYTRIAgent"

type service struct{ p *WinPlatform }

func (s *service) Execute(args []string, req <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	status <- svc.Status{State: svc.StartPending}
	a := NewAgent(s.p)
	setRecovery()
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			if err := a.Init(); err != nil {
				s.p.Log("Start: %v — retrying in 5 minutes", err)
				select {
				case <-time.After(5 * time.Minute):
					continue
				case <-a.stop:
					return
				}
			}
			s.p.Log("NIYTRI Agent %s started (report every %d min, online signal every %d min)", Version, a.st.CheckinMinutes, a.st.PulseMinutes)
			a.Run()
			return
		}
	}()
	status <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown | svc.AcceptSessionChange}
	for {
		select {
		case c := <-req:
			switch c.Cmd {
			case svc.Interrogate:
				status <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending}
				a.Stop()
				select {
				case <-done:
				case <-time.After(10 * time.Second):
				}
				s.p.Log("NIYTRI Agent stopped")
				return false, 0
			}
		case <-done:
			return false, 0
		}
	}
}

// restart the service if it ever stops unexpectedly (1, 1 and 5 minutes)
func setRecovery() {
	m, err := mgr.Connect()
	if err != nil {
		return
	}
	defer m.Disconnect()
	s, err := m.OpenService(serviceName)
	if err != nil {
		return
	}
	defer s.Close()
	_ = s.SetRecoveryActions([]mgr.RecoveryAction{{Type: mgr.ServiceRestart, Delay: time.Minute}, {Type: mgr.ServiceRestart, Delay: time.Minute}, {Type: mgr.ServiceRestart, Delay: 5 * time.Minute}}, 86400)
}

func main() {
	isSvc, _ := svc.IsWindowsService()
	if isSvc {
		_ = svc.Run(serviceName, &service{p: NewWinPlatform()})
		return
	}
	cmd := ""
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	switch cmd {
	case "version", "--version", "-v":
		fmt.Println("NIYTRI Agent", Version)
	case "status":
		p := NewWinPlatform()
		st, err := p.LoadState()
		if err != nil {
			fmt.Println("Not enrolled yet (or run as Administrator):", err)
			os.Exit(1)
		}
		b, _ := json.MarshalIndent(map[string]any{"version": Version, "server": st.URL, "deviceId": st.DeviceID, "agentId": st.AgentID, "reportEveryMin": st.CheckinMinutes,
			"onlineSignalEveryMin": st.PulseMinutes, "paused": st.Paused, "policy": st.PolicyHash, "policyOk": st.PolicyOK, "usbTemporaryUntil": st.USBUntil, "migratedFrom": st.MigratedFrom}, "", "  ")
		fmt.Println(string(b))
	default:
		fmt.Println("NIYTRI Agent", Version, "— runs as the Windows service \"NIYTRI Agent\". Install with the MSI:")
		fmt.Println(`  msiexec /i NiytriAgent.msi SERVERURL=https://ithub.example.com INSTALLKEY=XXXX-XXXX-XXXX-XXXX /qn`)
		fmt.Println("Commands: niytri-agent.exe status | version")
	}
}
