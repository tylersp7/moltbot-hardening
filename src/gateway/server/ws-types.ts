import type { WebSocket } from "ws";

import type { ConnectParams } from "../protocol/index.js";

export type GatewayWsClient = {
  socket: WebSocket;
  connect: ConnectParams;
  connId: string;
  presenceKey?: string;
  /** Timestamp of last pong received (for idle timeout detection) */
  lastPongAt?: number;
};
