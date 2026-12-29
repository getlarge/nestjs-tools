import 'reflect-metadata';

import type { AmqpConnectionManager } from 'amqp-connection-manager';
import { randomUUID } from 'node:crypto';
import { firstValueFrom, fromEvent, timeout } from 'rxjs';

import { AmqpClient, AmqpServer } from '../src';
import { RMQ_URL } from './dummy.constants';

const options = {
  urls: [RMQ_URL],
  queue: `reconnect-${randomUUID()}`,
  queueOptions: { durable: false, expires: 60_000 },
  noAck: true,
};

it('forwards client and server listeners across reconnects and resumes request/reply', async () => {
  const client = new AmqpClient({ ...options, noReplyQueueAssert: true });
  const server = new AmqpServer({ ...options, maxConnectionAttempts: 1 });
  const clientConnect = jest.fn();
  const serverConnect = jest.fn();
  const clientReconnect = jest.fn();
  const serverReconnect = jest.fn();
  const clientDisconnect = jest.fn();
  const serverDisconnect = jest.fn();

  client.on('connect', clientConnect);
  server.on('connect', serverConnect);
  server.addHandler('echo', async (message: string) => message);

  try {
    await new Promise<void>((resolve, reject) => {
      void server.listen((error) => (error ? reject(error) : resolve()));
    });
    await client.connect();
    expect(clientConnect).toHaveBeenCalledTimes(1);
    expect(serverConnect).toHaveBeenCalledTimes(1);

    client.on('connect', clientReconnect);
    server.on('connect', serverReconnect);
    client.on('disconnect', clientDisconnect);
    server.on('disconnect', serverDisconnect);

    const request = (message: string) => firstValueFrom(client.send<string>('echo', message).pipe(timeout(5_000)));
    await expect(request('before reconnect')).resolves.toBe('before reconnect');

    const managers = [client.unwrap<AmqpConnectionManager>(), server.unwrap<AmqpConnectionManager>()];
    const reconnects = managers.map((manager) => firstValueFrom(fromEvent(manager, 'connect').pipe(timeout(5_000))));
    managers.forEach((manager) => manager.reconnect());
    await Promise.all(reconnects);

    expect(clientConnect).toHaveBeenCalledTimes(2);
    expect(serverConnect).toHaveBeenCalledTimes(2);
    expect(clientReconnect).toHaveBeenCalledTimes(1);
    expect(serverReconnect).toHaveBeenCalledTimes(1);
    expect(clientDisconnect).toHaveBeenCalledTimes(1);
    expect(serverDisconnect).toHaveBeenCalledTimes(1);
    await expect(request('after reconnect')).resolves.toBe('after reconnect');
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}, 20_000);
