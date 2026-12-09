//go:build !windows

package main

import "fmt"

type DesktopInputEvent struct {
	Kind     string  `json:"kind"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Button   int     `json:"button"`
	DeltaY   int     `json:"deltaY"`
	Key      string  `json:"key"`
	KeyCode  uint16  `json:"keyCode"`
	CtrlKey  bool    `json:"ctrlKey"`
	AltKey   bool    `json:"altKey"`
	ShiftKey bool    `json:"shiftKey"`
}

type DesktopFrame struct {
	Width      int    `json:"width"`
	Height     int    `json:"height"`
	Format     string `json:"format"`
	DataBase64 string `json:"dataBase64"`
}

type DesktopRelay struct{}

func NewDesktopRelay(_ func(DesktopFrame)) *DesktopRelay {
	return &DesktopRelay{}
}

func (r *DesktopRelay) Start(_ int) error {
	return fmt.Errorf("Session 1 remote desktop capture requires Windows (build with GOOS=windows GOARCH=amd64)")
}

func (r *DesktopRelay) SendInput(_ DesktopInputEvent) error { return nil }
func (r *DesktopRelay) Stop()                               {}

func RunCaptureSessionWorker(_ int, _ string, _ int) error {
	return fmt.Errorf("--capture-session is only supported on Windows")
}
