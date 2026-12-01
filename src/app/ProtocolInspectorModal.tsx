import React from "react";
import { ArrowDownLeft, ArrowUpRight, TerminalSquare, Trash2, X } from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";

export const ProtocolInspectorModal: React.FC = () => {
  const {
    protocolInspectorOpen,
    setProtocolInspectorOpen,
    protocolFrames,
  } = useAppStore();

  if (!protocolInspectorOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-4xl h-[78vh] flex flex-col rounded-2xl bg-zinc-950 border border-zinc-800 text-zinc-200 shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <TerminalSquare className="w-4 h-4 text-blue-400" />
            <span>ACP JSON-RPC 2.0 & Stream-JSON 实时通信帧监控 ({protocolFrames.length})</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => useAppStore.setState({ protocolFrames: [] })}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-zinc-400 hover:text-zinc-100"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空
            </button>
            <button
              onClick={() => setProtocolInspectorOpen(false)}
              className="p-1 rounded text-zinc-400 hover:text-zinc-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2 font-mono-code text-[11px] select-text">
          {protocolFrames.length === 0 ? (
            <div className="h-full flex items-center justify-center text-zinc-500">
              发送一条消息后，此处将实时展示与本地 `agy acp` / `stream-json` 交互的原始协议帧。
            </div>
          ) : (
            protocolFrames.map((f, idx) => (
              <div
                key={idx}
                className="p-2.5 rounded-lg bg-zinc-900/90 border border-zinc-800/80 space-y-1"
              >
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    {f.direction === "send" ? (
                      <ArrowUpRight className="w-3 h-3 text-blue-400" />
                    ) : (
                      <ArrowDownLeft className="w-3 h-3 text-emerald-400" />
                    )}
                    {f.direction.toUpperCase()} • {f.driver}
                  </span>
                  <span>{new Date(f.timestamp).toLocaleTimeString()}</span>
                </div>
                <pre className="whitespace-pre-wrap break-all text-zinc-300">
                  {f.payload}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
