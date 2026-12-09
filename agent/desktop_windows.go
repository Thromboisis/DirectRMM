//go:build windows

package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"log"
	"net"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modKernel32 = windows.NewLazySystemDLL("kernel32.dll")
	modWtsapi32 = windows.NewLazySystemDLL("wtsapi32.dll")
	modAdvapi32 = windows.NewLazySystemDLL("advapi32.dll")
	modUser32   = windows.NewLazySystemDLL("user32.dll")
	modGdi32    = windows.NewLazySystemDLL("gdi32.dll")

	procWTSGetActiveConsoleSessionId = modKernel32.NewProc("WTSGetActiveConsoleSessionId")
	procWTSQueryUserToken            = modWtsapi32.NewProc("WTSQueryUserToken")
	procDuplicateTokenEx             = modAdvapi32.NewProc("DuplicateTokenEx")
	procCreateProcessAsUserW         = modAdvapi32.NewProc("CreateProcessAsUserW")

	procGetSystemMetrics     = modUser32.NewProc("GetSystemMetrics")
	procGetDC                = modUser32.NewProc("GetDC")
	procReleaseDC            = modUser32.NewProc("ReleaseDC")
	procSendInput            = modUser32.NewProc("SendInput")
	procSetCursorPos         = modUser32.NewProc("SetCursorPos")
	procCreateCompatibleDC   = modGdi32.NewProc("CreateCompatibleDC")
	procDeleteDC             = modGdi32.NewProc("DeleteDC")
	procCreateCompatibleBmp  = modGdi32.NewProc("CreateCompatibleBitmap")
	procSelectObject         = modGdi32.NewProc("SelectObject")
	procDeleteObject         = modGdi32.NewProc("DeleteObject")
	procBitBlt               = modGdi32.NewProc("BitBlt")
	procGetDIBits            = modGdi32.NewProc("GetDIBits")
)

const (
	smCXScreen   = 0
	smCYScreen   = 1
	srccopy      = 0x00CC0020
	dibRGBColors = 0

	inputMouse    = 0
	inputKeyboard = 1

	mouseeventfMove       = 0x0001
	mouseeventfLeftDown   = 0x0002
	mouseeventfLeftUp     = 0x0004
	mouseeventfRightDown  = 0x0008
	mouseeventfRightUp    = 0x0010
	mouseeventfMiddleDown = 0x0020
	mouseeventfMiddleUp   = 0x0040
	mouseeventfWheel      = 0x0800
	mouseeventfAbsolute   = 0x8000

	keyeventfKeyUp   = 0x0002
	keyeventfUnicode = 0x0004
)

type DesktopInputEvent struct {
	Kind      string  `json:"kind"` // "mousemove" | "mousedown" | "mouseup" | "wheel" | "keydown" | "keyup"
	X         float64 `json:"x"`    // Normalized 0..1
	Y         float64 `json:"y"`    // Normalized 0..1
	Button    int     `json:"button"`
	DeltaY    int     `json:"deltaY"`
	Key       string  `json:"key"`
	KeyCode   uint16  `json:"keyCode"`
	CtrlKey   bool    `json:"ctrlKey"`
	AltKey    bool    `json:"altKey"`
	ShiftKey  bool    `json:"shiftKey"`
}

type DesktopFrame struct {
	Width      int    `json:"width"`
	Height     int    `json:"height"`
	Format     string `json:"format"`
	DataBase64 string `json:"dataBase64"`
}

// DesktopRelay runs inside the Session 0 service and manages an on-demand Session 1
// child process (`agent.exe --capture-session --ipc-port <port> --ipc-token <token>`).
type DesktopRelay struct {
	mu       sync.Mutex
	active   bool
	listener net.Listener
	conn     net.Conn
	proc     windows.Handle
	onFrame  func(DesktopFrame)
}

func NewDesktopRelay(onFrame func(DesktopFrame)) *DesktopRelay {
	return &DesktopRelay{onFrame: onFrame}
}

// Start launches `agent.exe --capture-session` inside the active Windows Console Session (Session 1)
// using WTSGetActiveConsoleSessionId + WTSQueryUserToken + DuplicateTokenEx + CreateProcessAsUserW.
func (r *DesktopRelay) Start(quality int) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.active {
		return nil
	}

	ipcToken, err := GenerateRandomHex(16)
	if err != nil {
		return err
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("open localhost IPC listener: %w", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port

	exePath, err := os.Executable()
	if err != nil {
		_ = ln.Close()
		return err
	}

	cmdLine := fmt.Sprintf(`"%s" --capture-session --ipc-port %d --ipc-token %s --quality %d`, exePath, port, ipcToken, quality)

	procHandle, err := launchInActiveConsoleSession(exePath, cmdLine)
	if err != nil {
		// If running interactively (not in Session 0 service), fall back to direct child spawn.
		log.Printf("[desktop] Session 0->1 elevation unavailable (%v); launching capture worker in current session", err)
		cmd := exec.Command(exePath, "--capture-session",
			"--ipc-port", fmt.Sprintf("%d", port),
			"--ipc-token", ipcToken,
			"--quality", fmt.Sprintf("%d", quality),
		)
		if startErr := cmd.Start(); startErr != nil {
			_ = ln.Close()
			return fmt.Errorf("launch capture worker: %w", startErr)
		}
		go func() { _ = cmd.Wait() }()
	} else {
		r.proc = procHandle
	}

	r.listener = ln
	r.active = true

	go r.acceptLoop(ln, ipcToken)
	return nil
}

func launchInActiveConsoleSession(exePath, cmdLine string) (windows.Handle, error) {
	sessionID, _, _ := procWTSGetActiveConsoleSessionId.Call()
	if sessionID == 0xFFFFFFFF {
		return 0, fmt.Errorf("no active console session")
	}

	var userToken windows.Token
	ret, _, callErr := procWTSQueryUserToken.Call(sessionID, uintptr(unsafe.Pointer(&userToken)))
	if ret == 0 {
		return 0, fmt.Errorf("WTSQueryUserToken(session %d): %w", sessionID, callErr)
	}
	defer userToken.Close()

	var primaryToken windows.Token
	const (
		tokenAllAccess    = 0x000F01FF
		securityImpersonation = 2
		tokenPrimary      = 1
	)
	ret, _, callErr = procDuplicateTokenEx.Call(
		uintptr(userToken),
		tokenAllAccess,
		0,
		securityImpersonation,
		tokenPrimary,
		uintptr(unsafe.Pointer(&primaryToken)),
	)
	if ret == 0 {
		return 0, fmt.Errorf("DuplicateTokenEx: %w", callErr)
	}
	defer primaryToken.Close()

	exePtr, _ := windows.UTF16PtrFromString(exePath)
	cmdPtr, _ := windows.UTF16PtrFromString(cmdLine)
	desktopPtr, _ := windows.UTF16PtrFromString(`winsta0\default`)

	var si windows.StartupInfo
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Desktop = desktopPtr

	var pi windows.ProcessInformation
	const createNoWindow = 0x08000000
	ret, _, callErr = procCreateProcessAsUserW.Call(
		uintptr(primaryToken),
		uintptr(unsafe.Pointer(exePtr)),
		uintptr(unsafe.Pointer(cmdPtr)),
		0, 0, 0,
		createNoWindow,
		0, 0,
		uintptr(unsafe.Pointer(&si)),
		uintptr(unsafe.Pointer(&pi)),
	)
	if ret == 0 {
		return 0, fmt.Errorf("CreateProcessAsUserW: %w", callErr)
	}
	_ = windows.CloseHandle(pi.Thread)
	return pi.Process, nil
}

func (r *DesktopRelay) acceptLoop(ln net.Listener, expectedToken string) {
	defer ln.Close()
	_ = ln.(*net.TCPListener).SetDeadline(time.Now().Add(15 * time.Second))
	conn, err := ln.Accept()
	if err != nil {
		return
	}
	reader := bufio.NewReader(conn)
	tokenLine, err := reader.ReadString('\n')
	if err != nil || string(bytes.TrimSpace([]byte(tokenLine))) != expectedToken {
		_ = conn.Close()
		return
	}

	r.mu.Lock()
	r.conn = conn
	r.mu.Unlock()

	for {
		var frameLen uint32
		if err := binary.Read(reader, binary.BigEndian, &frameLen); err != nil {
			break
		}
		if frameLen == 0 || frameLen > 16*1024*1024 {
			break
		}
		payload := make([]byte, frameLen)
		if _, err := io.ReadFull(reader, payload); err != nil {
			break
		}
		var frame DesktopFrame
		if err := json.Unmarshal(payload, &frame); err == nil && r.onFrame != nil {
			r.onFrame(frame)
		}
	}
	r.Stop()
}

func (r *DesktopRelay) SendInput(ev DesktopInputEvent) error {
	r.mu.Lock()
	conn := r.conn
	r.mu.Unlock()
	if conn == nil {
		return nil
	}
	line, err := json.Marshal(ev)
	if err != nil {
		return err
	}
	line = append(line, '\n')
	_, err = conn.Write(line)
	return err
}

func (r *DesktopRelay) Stop() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.active = false
	if r.conn != nil {
		_ = r.conn.Close()
		r.conn = nil
	}
	if r.listener != nil {
		_ = r.listener.Close()
		r.listener = nil
	}
	if r.proc != 0 {
		_ = windows.TerminateProcess(r.proc, 0)
		_ = windows.CloseHandle(r.proc)
		r.proc = 0
	}
}

// RunCaptureSessionWorker executes inside Session 1 (`agent.exe --capture-session`),
// captures GDI screen frames to JPEG, and injects mouse/keyboard events via Win32 SendInput.
func RunCaptureSessionWorker(ipcPort int, ipcToken string, quality int) error {
	if quality < 25 || quality > 95 {
		quality = 65
	}
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", ipcPort), 5*time.Second)
	if err != nil {
		return fmt.Errorf("connect to Session 0 relay: %w", err)
	}
	defer conn.Close()

	if _, err := fmt.Fprintf(conn, "%s\n", ipcToken); err != nil {
		return err
	}

	// Goroutine listening for input injection events from Session 0
	go func() {
		scanner := bufio.NewScanner(conn)
		for scanner.Scan() {
			var ev DesktopInputEvent
			if err := json.Unmarshal(scanner.Bytes(), &ev); err == nil {
				injectWin32Input(ev)
			}
		}
	}()

	ticker := time.NewTicker(100 * time.Millisecond) // ~10 FPS on-demand stream
	defer ticker.Stop()

	for range ticker.C {
		frame, err := captureDesktopFrameJPEG(quality)
		if err != nil {
			continue
		}
		raw, err := json.Marshal(frame)
		if err != nil {
			continue
		}
		if err := binary.Write(conn, binary.BigEndian, uint32(len(raw))); err != nil {
			return nil
		}
		if _, err := conn.Write(raw); err != nil {
			return nil
		}
	}
	return nil
}

type bitmapInfoHeader struct {
	BiSize          uint32
	BiWidth         int32
	BiHeight        int32
	BiPlanes        uint16
	BiBitCount      uint16
	BiCompression   uint32
	BiSizeImage     uint32
	BiXPelsPerMeter int32
	BiYPelsPerMeter int32
	BiClrUsed       uint32
	BiClrImportant  uint32
}

func captureDesktopFrameJPEG(quality int) (DesktopFrame, error) {
	w, _, _ := procGetSystemMetrics.Call(smCXScreen)
	h, _, _ := procGetSystemMetrics.Call(smCYScreen)
	width, height := int(w), int(h)
	if width <= 0 || height <= 0 {
		return DesktopFrame{}, fmt.Errorf("invalid screen metrics %dx%d", width, height)
	}

	hdcScreen, _, _ := procGetDC.Call(0)
	if hdcScreen == 0 {
		return DesktopFrame{}, fmt.Errorf("GetDC failed")
	}
	defer procReleaseDC.Call(0, hdcScreen)

	hdcMem, _, _ := procCreateCompatibleDC.Call(hdcScreen)
	if hdcMem == 0 {
		return DesktopFrame{}, fmt.Errorf("CreateCompatibleDC failed")
	}
	defer procDeleteDC.Call(hdcMem)

	hBitmap, _, _ := procCreateCompatibleBmp.Call(hdcScreen, w, h)
	if hBitmap == 0 {
		return DesktopFrame{}, fmt.Errorf("CreateCompatibleBitmap failed")
	}
	defer procDeleteObject.Call(hBitmap)

	prevObj, _, _ := procSelectObject.Call(hdcMem, hBitmap)
	defer procSelectObject.Call(hdcMem, prevObj)

	procBitBlt.Call(hdcMem, 0, 0, w, h, hdcScreen, 0, 0, srccopy)

	bi := bitmapInfoHeader{
		BiSize:        uint32(unsafe.Sizeof(bitmapInfoHeader{})),
		BiWidth:       int32(width),
		BiHeight:      -int32(height), // top-down DIB
		BiPlanes:      1,
		BiBitCount:    32,
		BiCompression: 0, // BI_RGB
	}

	buf := make([]byte, width*height*4)
	procGetDIBits.Call(
		hdcMem,
		hBitmap,
		0,
		uintptr(height),
		uintptr(unsafe.Pointer(&buf[0])),
		uintptr(unsafe.Pointer(&bi)),
		dibRGBColors,
	)

	img := image.NewRGBA(image.Rect(0, 0, width, height))
	// Convert BGRA -> RGBA
	for i := 0; i < len(buf); i += 4 {
		img.Pix[i] = buf[i+2]
		img.Pix[i+1] = buf[i+1]
		img.Pix[i+2] = buf[i]
		img.Pix[i+3] = 255
	}

	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, img, &jpeg.Options{Quality: quality}); err != nil {
		return DesktopFrame{}, err
	}

	return DesktopFrame{
		Width:      width,
		Height:     height,
		Format:     "image/jpeg",
		DataBase64: base64.StdEncoding.EncodeToString(encoded.Bytes()),
	}, nil
}

type mouseInput struct {
	Dx          int32
	Dy          int32
	MouseData   uint32
	DwFlags     uint32
	Time        uint32
	DwExtraInfo uintptr
}

type keybdInput struct {
	WVk         uint16
	WScan       uint16
	DwFlags     uint32
	Time        uint32
	DwExtraInfo uintptr
	_pad        [8]byte
}

type inputRecord struct {
	Type uint32
	_pad uint32
	Mi   mouseInput
}

type keyInputRecord struct {
	Type uint32
	_pad uint32
	Ki   keybdInput
}

func injectWin32Input(ev DesktopInputEvent) {
	w, _, _ := procGetSystemMetrics.Call(smCXScreen)
	h, _, _ := procGetSystemMetrics.Call(smCYScreen)
	screenX := int32(ev.X * float64(w))
	screenY := int32(ev.Y * float64(h))

	switch ev.Kind {
	case "mousemove":
		procSetCursorPos.Call(uintptr(screenX), uintptr(screenY))
	case "mousedown", "mouseup":
		procSetCursorPos.Call(uintptr(screenX), uintptr(screenY))
		var flags uint32
		if ev.Kind == "mousedown" {
			switch ev.Button {
			case 2:
				flags = mouseeventfRightDown
			case 1:
				flags = mouseeventfMiddleDown
			default:
				flags = mouseeventfLeftDown
			}
		} else {
			switch ev.Button {
			case 2:
				flags = mouseeventfRightUp
			case 1:
				flags = mouseeventfMiddleUp
			default:
				flags = mouseeventfLeftUp
			}
		}
		inp := inputRecord{
			Type: inputMouse,
			Mi:   mouseInput{DwFlags: flags},
		}
		procSendInput.Call(1, uintptr(unsafe.Pointer(&inp)), unsafe.Sizeof(inp))
	case "wheel":
		inp := inputRecord{
			Type: inputMouse,
			Mi: mouseInput{
				DwFlags:   mouseeventfWheel,
				MouseData: uint32(int32(-ev.DeltaY)),
			},
		}
		procSendInput.Call(1, uintptr(unsafe.Pointer(&inp)), unsafe.Sizeof(inp))
	case "keydown", "keyup":
		var flags uint32
		if ev.Kind == "keyup" {
			flags |= keyeventfKeyUp
		}
		var ki keybdInput
		if len(ev.Key) == 1 && !ev.CtrlKey && !ev.AltKey {
			utf16Char := syscall.StringToUTF16(ev.Key)
			ki = keybdInput{
				WScan:   utf16Char[0],
				DwFlags: flags | keyeventfUnicode,
			}
		} else if ev.KeyCode > 0 {
			ki = keybdInput{
				WVk:     ev.KeyCode,
				DwFlags: flags,
			}
		} else {
			return
		}
		inp := keyInputRecord{
			Type: inputKeyboard,
			Ki:   ki,
		}
		procSendInput.Call(1, uintptr(unsafe.Pointer(&inp)), unsafe.Sizeof(inp))
	}
}
