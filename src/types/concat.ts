// 渲染进程侧看到的 Concat 端口类型（防腐层边界；字段名与主进程 concat-manager 对齐）。
export interface ConcatAutomationListing {
  version: number;
  address: string;
  token: string;
  pid: number;
  concat: string;
  apiVersion: string;
}

export interface ConcatStatus {
  installed: boolean;
  exePath: string | null;
  running: boolean;
  pids: number[];
  automation: ConcatAutomationListing | null;
  configDir: string;
  connected: boolean;
  embedded?: boolean;
  version: string | null;
  apiVersion: string | null;
}

export interface ConcatEnsureResult {
  ok: boolean;
  error?: string;
  address?: string;
  concat?: string;
  apiVersion?: string;
  launched?: boolean;
}

export interface ConcatCallResult {
  ok: boolean;
  method?: string;
  result?: unknown;
  error?: string;
}

export interface ConcatRpcEventWire {
  method: string;
  params?: unknown;
}
