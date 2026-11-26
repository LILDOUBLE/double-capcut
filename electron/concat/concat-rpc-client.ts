// SPDX-License-Identifier: AGPL-3.0-or-later
// 防腐层 · Concat JSON-RPC 客户端：行分隔 JSON over TCP。
// 协议（官方 concat-server/src/json.rs）：连接后首行必须是
//   {"jsonrpc":"2.0","id":1,"method":"auth","params":{"token":"..."}}
// 之后即标准 JSON-RPC 2.0；无 id 的行是事件通知（如 export.progress）。
import net from 'node:net';

export interface ConcatRpcEvent { method: string; params?: unknown }

type RpcMessage = {
  id?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: { code?: string } };
  method?: string;
  params?: unknown;
};

export class ConcatRpcClient {
  private sock: net.Socket | null = null;
  private buf = '';
  private nextId = 2; // id=1 固定留给 auth
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  onEvent: ((e: ConcatRpcEvent) => void) | null = null;

  get connected(): boolean { return this.sock !== null; }

  /** 连接并完成 auth 握手；握手后的行交给统一处理。 */
  connect(address: string, token: string, timeoutMs = 3000): Promise<void> {
    const [host, portRaw] = address.split(':');
    const port = Number(portRaw);
    return new Promise((resolve, reject) => {
      const sock = net.connect({ host, port });
      let helloDone = false;
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sock.destroy();
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error('Concat RPC auth 超时')), timeoutMs);
      sock.once('error', (e) => fail(e));
      sock.on('data', (chunk) => {
        this.buf += chunk.toString('utf-8');
        let idx: number;
        while ((idx = this.buf.indexOf('\n')) >= 0) {
          const line = this.buf.slice(0, idx).trim();
          this.buf = this.buf.slice(idx + 1);
          if (!line) continue;
          let msg: RpcMessage;
          try { msg = JSON.parse(line); } catch { continue; }
          if (!helloDone) {
            helloDone = true;
            if (msg.error) { fail(new Error(`auth 失败: ${msg.error.message}`)); return; }
            this.sock = sock;
            if (!settled) { settled = true; clearTimeout(timer); sock.once('close', () => this.dropSocket('连接已关闭')); resolve(); }
            continue; // 同 chunk 里握手之后的行继续走 handle
          }
          this.handle(msg);
        }
      });
      sock.once('connect', () => {
        sock.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'auth', params: { token } }) + '\n');
      });
    });
  }

  private handle(msg: RpcMessage): void {
    const id = msg.id;
    if (typeof id === 'number') {
      const p = this.pending.get(id);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(id);
        if (msg.error) p.reject(new Error(`${msg.error.message}${msg.error.data?.code ? ` (${msg.error.data.code})` : ''}`));
        else p.resolve(msg.result);
      }
      return;
    }
    if (typeof msg.method === 'string' && this.onEvent) {
      this.onEvent({ method: msg.method, params: msg.params });
    }
  }

  call<T = unknown>(method: string, params?: unknown, timeoutMs = 60_000): Promise<T> {
    if (!this.sock) return Promise.reject(new Error('Concat 引擎未连接'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`调用 ${method} 超时`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.sock!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  close(): void {
    const s = this.sock;
    this.dropSocket('已主动关闭');
    try { s?.destroy(); } catch { /* already gone */ }
  }

  private dropSocket(reason: string): void {
    this.sock = null;
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(`Concat 连接中断: ${reason}`)); }
    this.pending.clear();
  }
}
