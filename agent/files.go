package main

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const maxFileTransferBytes = 25 * 1024 * 1024 // 25 MiB cap per direct transfer

var (
	drivePathRe = regexp.MustCompile(`^[A-Za-z]:\\`)
	badNameRe   = regexp.MustCompile(`[<>:"/\\|?*\x00-\x1f]`)
)

type FileEntry struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	IsDir      bool   `json:"isDir"`
	Size       int64  `json:"size"`
	ModifiedAt string `json:"modifiedAt"`
}

// SanitizeWindowsPath enforces strict path-traversal protection:
// - Rejects null bytes, UNC paths (\\server\share), traversal segments (..), and NTFS ADS (:stream)
// - Requires an explicit drive letter root (e.g. C:\...)
func SanitizeWindowsPath(raw string) (string, error) {
	if raw == "" {
		return "", errors.New("path cannot be empty")
	}
	if strings.ContainsRune(raw, '\x00') {
		return "", errors.New("path contains null byte")
	}
	if strings.HasPrefix(raw, `\\`) || strings.HasPrefix(raw, "//") {
		return "", errors.New("UNC network paths are blocked")
	}

	normalized := strings.ReplaceAll(raw, "/", `\`)
	// Reject explicit dot-dot traversal segments before cleaning
	for _, seg := range strings.Split(normalized, `\`) {
		if seg == ".." {
			return "", errors.New("path traversal ('..') is forbidden")
		}
	}

	if !drivePathRe.MatchString(normalized) {
		// Allow "C:" and upgrade to "C:\"
		if len(normalized) == 2 && normalized[1] == ':' {
			normalized += `\`
		} else {
			return "", fmt.Errorf("invalid Windows path %q: must start with drive letter (e.g. C:\\)", raw)
		}
	}

	// Reject NTFS Alternate Data Streams (any colon after the drive letter colon at index 1)
	if strings.Contains(normalized[2:], ":") {
		return "", errors.New("NTFS alternate data streams are forbidden")
	}

	cleaned := filepath.Clean(normalized)
	if len(cleaned) == 2 && cleaned[1] == ':' {
		cleaned += `\`
	}
	return cleaned, nil
}

// SanitizeChildName validates a single folder or file name (no separators or traversal).
func SanitizeChildName(name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || trimmed == "." || trimmed == ".." {
		return "", errors.New("invalid entry name")
	}
	if badNameRe.MatchString(trimmed) {
		return "", fmt.Errorf("entry name %q contains disallowed characters", trimmed)
	}
	return trimmed, nil
}

// ListWindowsDrives probes available A:\ through Z:\ drive roots.
func ListWindowsDrives() []string {
	drives := make([]string, 0, 4)
	for c := 'A'; c <= 'Z'; c++ {
		root := fmt.Sprintf(`%c:\`, c)
		if _, err := os.Stat(root); err == nil {
			drives = append(drives, root)
		}
	}
	if len(drives) == 0 {
		drives = append(drives, `C:\`)
	}
	return drives
}

// ListDirectory lists entries in a validated Windows directory.
func ListDirectory(dirPath string) (string, []FileEntry, error) {
	safeDir, err := SanitizeWindowsPath(dirPath)
	if err != nil {
		return "", nil, err
	}
	entries, err := os.ReadDir(safeDir)
	if err != nil {
		return "", nil, fmt.Errorf("read directory %s: %w", safeDir, err)
	}

	result := make([]FileEntry, 0, len(entries))
	for _, e := range entries {
		info, infoErr := e.Info()
		var size int64
		var modTime string
		if infoErr == nil {
			size = info.Size()
			modTime = info.ModTime().UTC().Format(time.RFC3339)
		}
		result = append(result, FileEntry{
			Name:       e.Name(),
			Path:       filepath.Join(safeDir, e.Name()),
			IsDir:      e.IsDir(),
			Size:       size,
			ModifiedAt: modTime,
		})
	}

	sort.Slice(result, func(i, j int) bool {
		if result[i].IsDir != result[j].IsDir {
			return result[i].IsDir
		}
		return strings.ToLower(result[i].Name) < strings.ToLower(result[j].Name)
	})

	return safeDir, result, nil
}

// CreateFolder creates a single child directory safely inside parentDir.
func CreateFolder(parentDir, folderName string) (string, error) {
	safeParent, err := SanitizeWindowsPath(parentDir)
	if err != nil {
		return "", err
	}
	safeName, err := SanitizeChildName(folderName)
	if err != nil {
		return "", err
	}
	target := filepath.Join(safeParent, safeName)
	if !isStrictlyInside(safeParent, target) {
		return "", errors.New("resolved folder escapes parent directory")
	}
	if err := os.Mkdir(target, 0o755); err != nil {
		return "", fmt.Errorf("create folder: %w", err)
	}
	return target, nil
}

// UploadFile writes base64-encoded file bytes safely inside parentDir.
func UploadFile(parentDir, fileName, contentBase64 string) (string, int, error) {
	safeParent, err := SanitizeWindowsPath(parentDir)
	if err != nil {
		return "", 0, err
	}
	safeName, err := SanitizeChildName(fileName)
	if err != nil {
		return "", 0, err
	}
	decoded, err := base64.StdEncoding.DecodeString(contentBase64)
	if err != nil {
		return "", 0, fmt.Errorf("invalid base64 payload: %w", err)
	}
	if len(decoded) > maxFileTransferBytes {
		return "", 0, fmt.Errorf("file exceeds maximum direct transfer limit (%d bytes)", maxFileTransferBytes)
	}

	target := filepath.Join(safeParent, safeName)
	if !isStrictlyInside(safeParent, target) {
		return "", 0, errors.New("resolved file path escapes parent directory")
	}
	if err := os.WriteFile(target, decoded, 0o644); err != nil {
		return "", 0, fmt.Errorf("write uploaded file: %w", err)
	}
	return target, len(decoded), nil
}

// DownloadFile reads a validated file and returns its base64 payload.
func DownloadFile(filePath string) (string, string, int64, error) {
	safePath, err := SanitizeWindowsPath(filePath)
	if err != nil {
		return "", "", 0, err
	}
	info, err := os.Stat(safePath)
	if err != nil {
		return "", "", 0, fmt.Errorf("stat file: %w", err)
	}
	if info.IsDir() {
		return "", "", 0, errors.New("cannot download a directory directly")
	}
	if info.Size() > maxFileTransferBytes {
		return "", "", 0, fmt.Errorf("file exceeds maximum direct transfer limit (%d bytes)", maxFileTransferBytes)
	}
	data, err := os.ReadFile(safePath)
	if err != nil {
		return "", "", 0, fmt.Errorf("read file: %w", err)
	}
	return filepath.Base(safePath), base64.StdEncoding.EncodeToString(data), info.Size(), nil
}

// DeleteEntry deletes a file or directory safely, blocking drive root deletion.
func DeleteEntry(targetPath string) error {
	safePath, err := SanitizeWindowsPath(targetPath)
	if err != nil {
		return err
	}
	if len(safePath) <= 3 && strings.HasSuffix(safePath, `:\`) {
		return errors.New("refusing to delete a drive root")
	}
	return os.RemoveAll(safePath)
}

func isStrictlyInside(parent, child string) bool {
	p := strings.TrimRight(strings.ToLower(filepath.Clean(parent)), `\`) + `\`
	c := strings.ToLower(filepath.Clean(child))
	return strings.HasPrefix(c, p) && c != strings.TrimRight(p, `\`)
}
