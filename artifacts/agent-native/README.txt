NIYTRI Agent — native Windows agent (2.x)
- One Windows service (NIYTRIAgent, LocalSystem), installed by NiytriAgent.msi. No PowerShell, no scheduled tasks.
- Same signed protocol as the PowerShell agent 1.2+ (HMAC-SHA256, device token DPAPI-protected for the machine).
- Health report every N minutes and online signal every M minutes (Agent Settings in IT Hub); device policies,
  temporary USB windows (reverted on time even offline), IT notifications (shown on the user's screen), pause / resume
  and remote uninstall from IT Hub.
- 2.1.0: USB file activity — ReadDirectoryChangesW on each USB drive (removable, or a fixed disk on the USB bus);
  bursts merged into one event per file, local queue (10,000) sent in batches of 500; the drive handle is released
  on "query remove" (hidden message window) so ejecting is never blocked. Switched by IT Hub (Data collection).
- Installing over the PowerShell agent takes over the same device (reads its token) and removes the old tasks.
- Build: bash build.sh <version>   (Go 1.22+, msitools/wixl). Tests: go test ./... ; integration: see tests r142, r144.
