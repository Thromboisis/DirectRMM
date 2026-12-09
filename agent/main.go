package main

import (
	"bufio"
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"

	"github.com/kardianos/service"
)

type agentProgram struct {
	cfgPath      string
	portOverride int
	cancel       context.CancelFunc
}

func (p *agentProgram) Start(s service.Service) error {
	ctx, cancel := context.WithCancel(context.Background())
	p.cancel = cancel
	go p.run(ctx)
	return nil
}

func (p *agentProgram) run(ctx context.Context) {
	cfg, _, err := LoadOrInitConfig(p.cfgPath, p.portOverride)
	if err != nil {
		log.Fatalf("[directrmm] config init failed: %v", err)
	}

	cert, fp, err := EnsureSelfSignedCert(cfg.CertFile, cfg.KeyFile)
	if err != nil {
		log.Fatalf("[directrmm] TLS setup failed: %v", err)
	}

	var server *AgentServer
	ddns := NewDDNSWorker(cfg, func(newIP string) {
		if server != nil {
			server.BroadcastIPSync(newIP)
		}
	})
	server = NewAgentServer(cfg, cert, fp, ddns)

	go ddns.Start(ctx)
	if err := server.Start(ctx); err != nil {
		log.Printf("[directrmm] server stopped: %v", err)
	}
}

func (p *agentProgram) Stop(s service.Service) error {
	if p.cancel != nil {
		p.cancel()
	}
	return nil
}

func main() {
	// Parse global flags
	captureSession := flag.Bool("capture-session", false, "Run internal Session 1 remote desktop capture worker")
	ipcPort := flag.Int("ipc-port", 0, "Localhost IPC port for Session 1 capture worker")
	ipcToken := flag.String("ipc-token", "", "Shared IPC auth token for Session 1 capture worker")
	quality := flag.Int("quality", 65, "JPEG capture quality (25-95)")
	portFlag := flag.Int("port", 0, "Override listening TLS WebSocket port (default 9443)")
	configFlag := flag.String("config", "", "Path to config.json")
	flag.Parse()

	// Mode 2: Active Console Session 1 Capture Worker
	if *captureSession {
		if err := RunCaptureSessionWorker(*ipcPort, *ipcToken, *quality); err != nil {
			log.Fatalf("[capture-session] %v", err)
		}
		return
	}

	args := flag.Args()
	svcConfig := &service.Config{
		Name:        "DirectRMMAgent",
		DisplayName: "DirectRMM Windows Endpoint Agent",
		Description: "Zero-server direct P2P TLS WebSocket Windows RMM and on-demand Remote Desktop service.",
		// Empty UserName registers as LocalSystem on Windows so it starts before user logon.
		Arguments: buildServiceArgs(*configFlag, *portFlag),
	}

	prg := &agentProgram{
		cfgPath:      *configFlag,
		portOverride: *portFlag,
	}

	svc, err := service.New(prg, svcConfig)
	if err != nil {
		log.Fatalf("initialize service wrapper: %v", err)
	}

	if len(args) > 0 {
		switch args[0] {
		case "install":
			if _, _, err := LoadOrInitConfig(*configFlag, *portFlag); err != nil {
				log.Fatalf("init config before install: %v", err)
			}
			if err := svc.Install(); err != nil {
				log.Fatalf("install Windows service failed: %v", err)
			}
			fmt.Println("DirectRMMAgent installed as LocalSystem Windows Service.")
			fmt.Println("Next steps:")
			fmt.Println("  1. agent.exe set-password")
			fmt.Println("  2. agent.exe info")
			fmt.Println("  3. agent.exe start")
			return

		case "uninstall":
			if err := svc.Uninstall(); err != nil {
				log.Fatalf("uninstall service failed: %v", err)
			}
			fmt.Println("DirectRMMAgent service uninstalled.")
			return

		case "start":
			if err := svc.Start(); err != nil {
				log.Fatalf("start service failed: %v", err)
			}
			fmt.Println("DirectRMMAgent service started.")
			return

		case "stop":
			if err := svc.Stop(); err != nil {
				log.Fatalf("stop service failed: %v", err)
			}
			fmt.Println("DirectRMMAgent service stopped.")
			return

		case "set-password":
			cfg, _, err := LoadOrInitConfig(*configFlag, *portFlag)
			if err != nil {
				log.Fatalf("load config: %v", err)
			}
			var pwd string
			if len(args) >= 2 {
				pwd = args[1]
			} else {
				fmt.Print("Enter new administrator password (min 8 chars): ")
				reader := bufio.NewReader(os.Stdin)
				line, _ := reader.ReadString('\n')
				pwd = strings.TrimSpace(line)
			}
			if err := cfg.SetPassword(pwd); err != nil {
				log.Fatalf("set-password failed: %v", err)
			}
			fmt.Println("Password hash updated securely in config.json.")
			return

		case "info":
			cfg, _, err := LoadOrInitConfig(*configFlag, *portFlag)
			if err != nil {
				log.Fatalf("load config: %v", err)
			}
			_, fp, err := EnsureSelfSignedCert(cfg.CertFile, cfg.KeyFile)
			if err != nil {
				log.Fatalf("ensure TLS cert: %v", err)
			}
			fmt.Println("=== DirectRMM Endpoint Info ===")
			fmt.Printf("Port            : %d\n", cfg.Port)
			fmt.Printf("Agent Key       : %s\n", cfg.AgentKey)
			fmt.Printf("TLS Fingerprint : %s\n", fp)
			fmt.Printf("Password Set    : %v\n", cfg.HasPassword())
			fmt.Printf("DDNS Provider   : %s (enabled=%v)\n", cfg.DDNS.Provider, cfg.DDNS.Enabled)
			return

		default:
			fmt.Printf("Unknown command %q\nUsage: agent.exe [install|uninstall|start|stop|set-password|info] [--port 9443] [--config path]\n", args[0])
			os.Exit(1)
		}
	}

	// Default: run as Windows Service (or foreground console when run interactively)
	if err := svc.Run(); err != nil {
		log.Fatalf("service run error: %v", err)
	}
}

func buildServiceArgs(cfgPath string, port int) []string {
	var out []string
	if cfgPath != "" {
		out = append(out, "--config", cfgPath)
	}
	if port > 0 {
		out = append(out, "--port", fmt.Sprintf("%d", port))
	}
	return out
}
