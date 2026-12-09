import React, { useEffect, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Eraser, RotateCcw } from 'lucide-react';
import type { ShellKind } from '../types/rmm';

interface ShellTabProps {
  shellKind: ShellKind;
  onChangeShellKind: (kind: ShellKind) => void;
  onSendInput: (data: string) => void;
  onRestartShell: (kind: ShellKind) => void;
  registerOutputWriter: (writer: ((chunk: string) => void) | null) => void;
}

export const ShellTab: React.FC<ShellTabProps> = ({
  shellKind,
  onChangeShellKind,
  onSendInput,
  onRestartShell,
  registerOutputWriter,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sendInputRef = useRef(onSendInput);
  sendInputRef.current = onSendInput;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.35,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: {
        background: '#090D14',
        foreground: '#E2E8F0',
        cursor: '#60A5FA',
        selectionBackground: 'rgba(59, 130, 246, 0.35)',
        black: '#0F172A',
        red: '#F87171',
        green: '#34D399',
        yellow: '#FBBF24',
        blue: '#60A5FA',
        magenta: '#C084FC',
        cyan: '#22D3EE',
        white: '#F1F5F9',
      },
      convertEol: false,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    fitAddon.fit();

    const disposable = term.onData((data) => {
      sendInputRef.current(data);
    });

    termRef.current = term;
    fitRef.current = fitAddon;
    registerOutputWriter((chunk: string) => {
      term.write(chunk);
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
      } catch {
        // ignore resize race
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      disposable.dispose();
      registerOutputWriter(null);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [registerOutputWriter]);

  const handleToggleShell = (next: ShellKind) => {
    if (next === shellKind) return;
    termRef.current?.reset();
    onChangeShellKind(next);
  };

  const handleClear = () => {
    termRef.current?.clear();
  };

  const handleRestart = () => {
    termRef.current?.reset();
    onRestartShell(shellKind);
  };

  return (
    <div className="flex h-full flex-col bg-[#090D14]">
      {/* Shell Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232D3F] bg-[#111827] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div
            role="group"
            aria-label="Select Windows shell"
            className="inline-flex items-center rounded-md border border-[#232D3F] bg-[#0B0F17] p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => handleToggleShell('powershell')}
              aria-pressed={shellKind === 'powershell'}
              className={`rounded px-3 py-1 font-medium whitespace-nowrap transition-colors cursor-pointer ${
                shellKind === 'powershell'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              PowerShell (powershell.exe)
            </button>
            <button
              type="button"
              onClick={() => handleToggleShell('cmd')}
              aria-pressed={shellKind === 'cmd'}
              className={`rounded px-3 py-1 font-medium whitespace-nowrap transition-colors cursor-pointer ${
                shellKind === 'cmd'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              CMD (cmd.exe)
            </button>
          </div>
          <span className="hidden md:inline text-xs text-slate-400">
            Direct stdin/stdout/stderr stream
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232D3F] bg-[#0B0F17] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white whitespace-nowrap cursor-pointer"
          >
            <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </button>
          <button
            type="button"
            onClick={handleRestart}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232D3F] bg-[#0B0F17] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Shell
          </button>
        </div>
      </div>

      {/* Embedded xterm.js viewport */}
      <div
        ref={containerRef}
        data-testid="xterm-container"
        onClick={() => termRef.current?.focus()}
        className="flex-1 min-h-[360px] p-3 overflow-hidden"
      />
    </div>
  );
};
