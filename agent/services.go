package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// Strict regex for Windows service names to prevent command injection.
var validServiceNameRe = regexp.MustCompile(`^[a-zA-Z0-9._-]+$`)

type WindowsService struct {
	Name        string `json:"name"`
	DisplayName string `json:"displayName"`
	Status      string `json:"status"`
	StartType   string `json:"startType"`
}

func ValidateServiceName(name string) error {
	if !validServiceNameRe.MatchString(name) {
		return fmt.Errorf("invalid service name %q: must match ^[a-zA-Z0-9._-]+$", name)
	}
	return nil
}

// ListWindowsServices runs Get-Service | ConvertTo-Json and normalizes numeric enum values.
func ListWindowsServices(ctx context.Context) ([]WindowsService, error) {
	runCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	psScript := `Get-Service | Select-Object Name, DisplayName, @{Name='Status';Expression={$_.Status.ToString()}}, @{Name='StartType';Expression={$_.StartType.ToString()}} | ConvertTo-Json -Compress`
	cmd := exec.CommandContext(runCtx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", psScript)

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("query services failed: %v (%s)", err, strings.TrimSpace(stderr.String()))
	}

	raw := bytes.TrimSpace(stdout.Bytes())
	if len(raw) == 0 {
		return []WindowsService{}, nil
	}

	// PowerShell ConvertTo-Json returns a single object if only 1 item exists
	if raw[0] == '{' {
		var single WindowsService
		if err := json.Unmarshal(raw, &single); err != nil {
			return nil, err
		}
		return []WindowsService{single}, nil
	}

	var items []WindowsService
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, fmt.Errorf("parse Get-Service JSON: %w", err)
	}
	return items, nil
}

// ControlWindowsService performs start, stop, or restart on a strictly validated service name.
func ControlWindowsService(ctx context.Context, name, action string) error {
	if err := ValidateServiceName(name); err != nil {
		return err
	}

	var verb string
	switch action {
	case "start":
		verb = "Start-Service"
	case "stop":
		verb = "Stop-Service -Force"
	case "restart":
		verb = "Restart-Service -Force"
	default:
		return fmt.Errorf("unsupported service action: %q", action)
	}

	runCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	// Pass the validated service name as an explicit PowerShell parameter (never string-interpolated).
	script := fmt.Sprintf("& { param([string]$svcName) %s -Name $svcName -ErrorAction Stop }", verb)
	cmd := exec.CommandContext(runCtx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script, name)

	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("%s %s failed: %v (%s)", action, name, err, strings.TrimSpace(stderr.String()))
	}
	return nil
}
