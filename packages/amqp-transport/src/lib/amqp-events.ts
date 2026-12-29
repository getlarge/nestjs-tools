import type { RmqEvents } from '@nestjs/microservices';

// The transport's public on() methods pair the event and callback before forwarding.
// Manager 4 and 5 both accept these events, with different listener declarations.
export interface RmqListenerTarget {
  on(event: keyof RmqEvents, callback: RmqEvents[keyof RmqEvents]): void;
  addListener(event: keyof RmqEvents, callback: RmqEvents[keyof RmqEvents]): void;
}
