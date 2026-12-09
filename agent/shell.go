package main

import (
	"fmt"
	"io"
	"os/exec"
	"sync"
)

// ShellSession manages an interactive PowerShell or CMD subprocess.
type ShellSession struct {
	mu     sync.Mutex
	kind   string
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	closed bool
}

func StartShellSession(kind string, onOutput func(stream, data string)) (*ShellSession, error) {
	var exe string
	var args []string

	switch kind {
	case "powershell":
		exe = "powershell.exe"
		args = []string{"-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass"}
	case "cmd":
		exe = "cmd.exe"
		args = []string{"/Q"}
	default:
		return nil, fmt.Errorf("unsupported shell type %q (expected powershell or cmd)", kind)
	}

	cmd := exec.Command(exe, args...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("open stdin pipe: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("open stdout pipe: %w", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, fmt.Errorf("open stderr pipe: %w", err)
	}

	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start %s: %w", exe, err)
	}

	sess := &ShellSession{
		kind:  kind,
		cmd:   cmd,
		stdin: stdin,
	}

	pipeReader := func(stream string, r io.Reader) {
		buf := make([]byte, 4096)
		for {
			n, readErr := r.Read(buf)
			if n > 0 {
				onOutput(stream, string(buf[:n]))
			}
			if readErr != nil {
				return
			}
		}
	}

	go pipeReader("stdout", stdout)
	go pipeReader("stderr", stderr)
	go func() {
		_ = cmd.Wait()
		sess.mu.Lock()
		sess.closed = true
		sess.mu.Unlock()
	}()

	return sess, nil
}

func (s *ShellSession) Write(data string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.stdin == nil {
		return fmt.Errorf("shell session is closed")
	}
	_, err := io.WriteString(s.stdin, data)
	return err
}

func (s *ShellSession) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	s.closed = true
	if s.stdin != nil {
		_ = s.stdin.Close()
	}
	if s.cmd != nil && s.cmd.Process != nil {
		_ = s.cmd.Process.Kill()
	}
}
