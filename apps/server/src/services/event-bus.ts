import { EventEmitter } from "node:events";

export interface OrderUpdateEvent {
  seq: number;
  orderId: string;
  userId: string;
  status: string;
  message: string;
  etaMinutes: number;
  delayedExtraMinutes: number;
  createdAt: string;
}

/**
 * In-process pub/sub bus backing live SSE order tracking (G3) & Late Order Rescue (S4).
 * Clients reconnect cleanly using persisted `order_events` rows via `Last-Event-ID`.
 */
export class OrderEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(500);
  }

  publish(event: OrderUpdateEvent): void {
    this.emitter.emit(`order:${event.orderId}`, event);
    this.emitter.emit(`user:${event.userId}`, event);
  }

  subscribeOrder(orderId: string, listener: (event: OrderUpdateEvent) => void): () => void {
    const channel = `order:${orderId}`;
    this.emitter.on(channel, listener);
    return () => this.emitter.off(channel, listener);
  }

  subscribeUser(userId: string, listener: (event: OrderUpdateEvent) => void): () => void {
    const channel = `user:${userId}`;
    this.emitter.on(channel, listener);
    return () => this.emitter.off(channel, listener);
  }
}
